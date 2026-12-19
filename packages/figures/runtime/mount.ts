/**
 * Plays a figure that has steps. `mount(element, result)` puts the figure's SVG into `element` with a caption and
 * Back / Next / Replay under it, and plays the timeline `renderFigure` made, with the Web Animations API.
 *
 * This file imports nothing, so a page can load it alone. It decides nothing about how things move: every time,
 * distance and order is in the timeline (`src/motion/timeline.ts` says what an action is). It also trusts nothing in
 * it: a key is only ever looked up in a table of the SVG's own elements, a number is checked to be one before it is
 * written into a style, and a caption is set as text.
 */

export interface MountOptions {
  /** Whether the steps play one after another on their own once the figure is on screen. Default: yes. */
  autoplay?: boolean;
  /** Whether the caption and buttons are added under the figure. Default: yes. */
  controls?: boolean;
  /** Called whenever the step changes, with its number from 1 (0 before the first) and its caption. */
  onStep?: (step: number, caption: string) => void;
}

export interface Player {
  /** The step showing, counted from 1; 0 before the first. */
  readonly step: number;
  readonly steps: number;
  next(): void;
  back(): void;
  replay(): void;
  /** Shows the figure as it stands after `step`, without motion. */
  go(step: number): void;
  /** Stops everything and takes the figure out of the element. */
  destroy(): void;
}

type Action = unknown[];
interface Step {
  c: string;
  d: number;
  a: Action[];
}
interface State {
  o: number;
  t: string;
}

const OPACITY = 0;
const POSE = 1;
const DRAW = 2;
const PULSE = 3;

const EASE = {
  fade: "ease-out",
  arrive: "cubic-bezier(.2,.7,.2,1)",
  move: "cubic-bezier(.45,0,.2,1)",
  draw: "cubic-bezier(.4,0,.2,1)",
  pulse: "cubic-bezier(.4,0,.6,1)",
};
/** How long a step is left to be read before the next plays on its own: a base, and more for a longer caption. */
const HOLD = { base: 1100, perLetter: 35, most: 4500 };
const MOST_STEPS = 40;
const MOST_ACTIONS = 4000;
const COLOUR = /^#[0-9a-f]{3,8}$/i;
const SVG_SPACE = "http://www.w3.org/2000/svg";

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** One pose of a POSE action, starting at entry `at`, as a CSS transform about the action's origin. */
function transformOf(action: Action, at: number): string {
  const ox = num(action[5]);
  const oy = num(action[6]);
  const [dx, dy, turn, sx, sy] = [0, 1, 2, 3, 4].map((k) => num(action[at + k]));
  return `translate(${dx}px,${dy}px) translate(${ox}px,${oy}px) rotate(${turn}deg) scale(${sx},${sy}) translate(${-ox}px,${-oy}px)`;
}

function restOf(action: Action): string {
  return transformOf([0, 0, 0, 0, 0, action[5], action[6], 0, 0, 0, 1, 1], 7);
}

function readSteps(timeline: unknown): Step[] {
  const raw = listOf((timeline as { steps?: unknown } | null)?.steps).slice(0, MOST_STEPS);
  return raw.map((entry) => {
    const step = (entry ?? {}) as { c?: unknown; d?: unknown; a?: unknown };
    const actions = listOf(step.a).slice(0, MOST_ACTIONS).filter(Array.isArray) as Action[];
    return { c: String(step.c ?? "").slice(0, 400), d: num(step.d), a: actions };
  });
}

/**
 * The SVG text as an element, or nothing if it is not an SVG or carries a script or an event handler. It is read
 * as XML, which is what the engine writes: markup only a forgiving HTML reader would accept is refused whole, so
 * nothing is ever guessed at. A document made by a parser runs no script, whatever is in it.
 */
function parseSvg(text: string): SVGSVGElement | undefined {
  const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = parsed.documentElement;
  if (root.localName !== "svg" || root.namespaceURI !== SVG_SPACE) return undefined;
  if (parsed.getElementsByTagName("parsererror").length > 0) return undefined;
  for (const element of [root, ...root.querySelectorAll("*")]) {
    if (element.localName === "script" || element.localName === "foreignObject") return undefined;
    for (const attribute of element.attributes) {
      if (attribute.name.toLowerCase().startsWith("on")) return undefined;
    }
  }
  return document.importNode(root, true) as unknown as SVGSVGElement;
}

function button(label: string, act: () => void): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = label;
  made.style.cssText = "font:inherit;color:inherit;background:none;border:1px solid;border-color:inherit;border-radius:7px;padding:3px 10px;cursor:pointer";
  made.addEventListener("click", act);
  return made;
}

export function mount(element: Element, result: string | { svg: string; timeline?: unknown }, options: MountOptions = {}): Player | undefined {
  const text = typeof result === "string" ? result : result.svg;
  const svg = parseSvg(String(text));
  if (svg === undefined) return undefined;
  let timeline: unknown = typeof result === "string" ? undefined : result.timeline;
  if (timeline === undefined) {
    try {
      timeline = JSON.parse(svg.getAttribute("data-timeline") ?? "null");
    } catch {
      timeline = undefined;
    }
  }
  svg.removeAttribute("data-timeline");
  const steps = readSteps(timeline);
  const init = listOf((timeline as { init?: unknown } | null)?.init).filter(Array.isArray) as unknown[][];
  const ink = ((timeline as { ink?: unknown } | null)?.ink ?? {}) as Record<string, unknown>;
  const colour = (name: string, fallback: string): string => (typeof ink[name] === "string" && COLOUR.test(ink[name]) ? ink[name] : fallback);

  // Everything a step can name, by its key. A key from the timeline is only ever looked up here.
  const marked = new Map<string, SVGElement[]>();
  for (const found of svg.querySelectorAll<SVGElement>("[data-k]")) {
    const key = found.getAttribute("data-k") ?? "";
    marked.set(key, [...(marked.get(key) ?? []), found]);
    // The SVG came as it stands after its last step; from here on the styles set below say how it stands.
    if (found.localName === "g") for (const name of ["opacity", "transform", "display"]) found.removeAttribute(name);
  }
  const states = new Map<string, State>();
  const stateOf = (key: string): State => {
    let state = states.get(key);
    if (state === undefined) states.set(key, (state = { o: 1, t: "" }));
    return state;
  };
  const paint = (key: string): void => {
    const state = stateOf(key);
    for (const one of marked.get(key) ?? []) {
      one.style.opacity = state.o === 1 ? "" : String(state.o);
      one.style.transform = state.t;
    }
  };

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let current = -1;
  let running: Animation[] = [];
  let timer = 0;
  let auto = options.autoplay !== false && !still;
  let onScreen = false;
  // Without motion nothing starts by itself.
  let started = still;

  const wrap = document.createElement("div");
  wrap.tabIndex = 0;
  wrap.style.cssText = `color:${colour("text", "inherit")};font:13px/1.4 system-ui,sans-serif;outline-offset:4px`;
  wrap.append(svg);
  const caption = document.createElement("p");
  caption.setAttribute("aria-live", "polite");
  caption.style.cssText = "margin:0;flex:1;min-width:0";
  const count = document.createElement("span");
  count.style.cssText = `color:${colour("muted", "inherit")};font-variant-numeric:tabular-nums`;
  const back = button("Back", () => leave(() => player.back()));
  const next = button("Next", () => leave(() => player.next()));
  const again = button("Replay", () => player.replay());
  if (options.controls !== false) {
    const bar = document.createElement("div");
    bar.style.cssText = `display:flex;gap:8px;align-items:center;padding:8px 2px 0;border-color:${colour("line", "currentColor")}`;
    bar.append(caption, count, back, next, again);
    wrap.append(bar);
  }

  const stop = (): void => {
    clearTimeout(timer);
    for (const animation of running) animation.cancel();
    running = [];
  };
  /** A step taken by hand ends playing on its own. */
  const leave = (act: () => void): void => {
    auto = false;
    act();
  };
  const tell = (): void => {
    caption.textContent = steps[current]?.c ?? "";
    count.textContent = `${current + 1} / ${steps.length}`;
    back.disabled = current < 0;
    next.disabled = current >= steps.length - 1;
    options.onStep?.(current + 1, steps[current]?.c ?? "");
  };
  const animate = (key: unknown, frames: Keyframe[], action: Action, easing: string, more: KeyframeAnimationOptions = {}): void => {
    const duration = num(action[3]);
    if (still || duration <= 0) return;
    for (const one of marked.get(String(key)) ?? []) {
      running.push(one.animate(frames, { duration, delay: num(action[2]), easing, fill: "backwards", ...more }));
    }
  };
  /** Sets where an action leaves things and, when `moving`, plays how they get there. */
  const perform = (action: Action, moving: boolean): void => {
    const key = String(action[1]);
    if (action[0] === OPACITY) {
      const state = stateOf(key);
      const to = Math.max(0, Math.min(1, num(action[4])));
      if (moving) animate(key, [{ opacity: state.o }, { opacity: to }], action, EASE.fade);
      state.o = to;
      paint(key);
    }
    if (action[0] === POSE && action.length >= 12) {
      const state = stateOf(key);
      const frames: Keyframe[] = [];
      if (!action[4]) frames.push({ transform: state.t || restOf(action) });
      for (let at = 7; at + 4 < action.length; at += 5) frames.push({ transform: transformOf(action, at) });
      if (moving) animate(key, frames, action, action[4] ? EASE.arrive : EASE.move);
      state.t = String(frames[frames.length - 1]?.transform ?? "");
      paint(key);
    }
    if (!moving) return;
    if (action[0] === DRAW) animate(key, [{ strokeDashoffset: num(action[4]) }, { strokeDashoffset: 0 }], action, EASE.draw);
    if (action[0] === PULSE) {
      const frames = [
        { opacity: 0, strokeDashoffset: num(action[4]) },
        { opacity: 1, offset: 0.15 },
        { opacity: 1, offset: 0.8 },
        { opacity: 0, strokeDashoffset: num(action[5]) },
      ];
      animate(key, frames, action, EASE.pulse, { fill: "none", iterations: Math.max(1, Math.min(4, num(action[6]))) });
    }
  };
  const go = (step: number): void => {
    stop();
    states.clear();
    for (const key of marked.keys()) stateOf(key);
    for (const [key, opacity] of init) stateOf(String(key)).o = num(opacity);
    current = Math.max(-1, Math.min(steps.length - 1, Math.round(num(step)) - 1));
    for (let k = 0; k <= current; k++) for (const action of steps[k]!.a) perform(action, false);
    for (const key of marked.keys()) paint(key);
    tell();
  };
  const queue = (): void => {
    clearTimeout(timer);
    const step = steps[current];
    if (!auto || !onScreen || step === undefined || current >= steps.length - 1) return;
    const hold = Math.min(HOLD.most, HOLD.base + step.c.length * HOLD.perLetter);
    timer = window.setTimeout(() => player.next(), step.d + hold);
  };
  const play = (): void => {
    if (current >= steps.length - 1) return;
    // Whatever was still moving is where it was going: the styles already say so.
    stop();
    current += 1;
    for (const action of steps[current]!.a) perform(action, true);
    tell();
    queue();
  };

  const player: Player = {
    get step() {
      return current + 1;
    },
    steps: steps.length,
    next: play,
    back: () => go(current),
    replay: () => {
      auto = options.autoplay !== false && !still;
      go(0);
      play();
    },
    go: (step) => leave(() => go(step)),
    destroy: () => {
      stop();
      watcher.disconnect();
      wrap.remove();
    },
  };

  wrap.addEventListener("keydown", (event) => {
    if (event.target !== wrap) return;
    if (event.key === "ArrowRight") leave(() => player.next());
    else if (event.key === "ArrowLeft") leave(() => player.back());
    else if (event.key === "Home") player.replay();
    else return;
    event.preventDefault();
  });
  // Off screen nothing plays: what is moving waits where it is, and the first step waits to be seen.
  const watcher = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1]?.isIntersecting === true;
    for (const animation of running) {
      if (animation.playState === "finished") continue;
      if (onScreen) animation.play();
      else animation.pause();
    }
    if (!onScreen) clearTimeout(timer);
    else if (!started) {
      started = true;
      play();
    } else queue();
  });

  element.replaceChildren(wrap);
  // Without motion the figure opens on its first step, there to be stepped through by hand.
  go(still ? 1 : 0);
  watcher.observe(wrap);
  return player;
}
