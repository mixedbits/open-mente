/**
 * Shows a figure in a page: plays one that has steps, and lets one in 3D be turned. `mount(element, result)` puts
 * the figure's SVG into `element`; for steps it adds a caption and Back / Next / Replay under it and plays the
 * timeline `renderFigure` made, with the Web Animations API; a 3D figure is turned by dragging it.
 *
 * This file imports nothing, so a page can load it alone (`runtime/mount.ts` is the same with the engine at hand,
 * for a caller that has a spec and no result yet). It decides nothing about how things move: every time, distance
 * and order is in the timeline (`src/motion/timeline.ts` says what an action is). It also trusts nothing in it: a
 * key is only ever looked up in a table of the SVG's own elements, a number is checked to be one before it is
 * written into a style, and a caption is set as text.
 *
 * A 3D figure cannot be turned by sliding what is drawn: it is drawn again from the new side. The result of
 * `renderFigure` carries a function for that (`frame`), which is the engine; given a result without it, a 3D
 * figure still plays what its steps show, hide and dim, and stays seen from where it was drawn.
 *
 * What is mounted is a result of the engine, never text from anywhere else: the SVG is read as XML and has to be
 * made of exactly the elements and attributes the engine writes (`WRITTEN` below). Anything else is refused whole.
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
  /** Turns a 3D figure to be seen from `azimuth` degrees round and `elevation` degrees up; nothing for any other. */
  turnTo(azimuth: number, elevation: number): void;
  /** Stops everything and takes the figure out of the element. */
  destroy(): void;
}

/** A figure as `renderFigure` answers with it; only the SVG is needed. */
export interface Mountable {
  svg: string;
  timeline?: unknown;
  view?: { azimuth: number; elevation: number };
  frame?: (played: number, azimuth: number, elevation: number, holding?: boolean) => string;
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
const SCENE = 4;
const CAMERA = 5;
/** Degrees a 3D figure turns for each pixel dragged, and for each press of an arrow key. */
const DRAG_RATE = 0.45;
const KEY_TURN = 10;
/** The camera stops short of straight above and straight below, where "round" has no meaning. */
const MOST_ELEVATION = 88;
const TURN_KEYS: Record<string, [number, number]> = { ArrowLeft: [KEY_TURN, 0], ArrowRight: [-KEY_TURN, 0], ArrowUp: [0, KEY_TURN], ArrowDown: [0, -KEY_TURN] };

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
/** The most entries of what is hidden before the first step, and of one POSE action (its poses, five numbers each). */
const MOST_INIT = 4000;
const MOST_POSE = 7 + 5 * 64;
/** The longest any one motion lasts or waits to start, and the longest a step lasts, in milliseconds. */
const MOST_MOTION = 20_000;
const MOST_STEP = 60_000;
const COLOUR = /^#[0-9a-f]{3,8}$/i;
const SVG_SPACE = "http://www.w3.org/2000/svg";

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A time from a timeline, in milliseconds: never negative, never longer than the engine makes one. */
function time(value: unknown, most: number = MOST_MOTION): number {
  return Math.max(0, Math.min(most, num(value)));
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
    // Only a string is a caption: turning anything else into one could run code of the timeline's own.
    const caption = typeof step.c === "string" ? step.c.slice(0, 400) : "";
    return { c: caption, d: time(step.d, MOST_STEP), a: actions };
  });
}

/** Every element the engine writes, with every attribute it writes on it. Nothing else is ever mounted. */
const WRITTEN: Readonly<Record<string, readonly string[]>> = {
  circle: "cx cy fill fill-opacity opacity r stroke stroke-width".split(" "),
  clipPath: "clip-path id".split(" "),
  defs: [],
  ellipse: "cx cy fill opacity rx ry transform".split(" "),
  feDropShadow: "dx dy flood-color flood-opacity stdDeviation".split(" "),
  feGaussianBlur: ["stdDeviation"],
  filter: "filterUnits height id width x y".split(" "),
  g: "clip-path data-k display fill filter id mask opacity stroke stroke-linecap stroke-linejoin stroke-width transform".split(" "),
  linearGradient: "gradientUnits id x1 x2 y1 y2".split(" "),
  mask: "height id maskUnits width x y".split(" "),
  path: "clip-path clip-rule d data-k fill fill-opacity fill-rule id opacity paint-order pathLength stroke stroke-dasharray stroke-linecap stroke-linejoin stroke-opacity stroke-width transform".split(" "),
  pattern: "height id patternUnits width".split(" "),
  radialGradient: "cx cy fx fy gradientUnits id r".split(" "),
  rect: "fill height mask opacity rx width x y".split(" "),
  stop: "offset stop-color".split(" "),
  svg: "aria-label data-timeline font-family height role style viewBox width x y".split(" "),
  text: "fill font-size font-style font-weight letter-spacing paint-order stroke stroke-linejoin stroke-opacity stroke-width text-anchor x y".split(" "),
  use: "fill href stroke stroke-linejoin stroke-opacity stroke-width transform".split(" "),
};
/** The one style the engine writes, on the figure itself. */
const FIGURE_STYLE = "font-variant-numeric:tabular-nums;max-width:100%;height:auto";
/** A reference to something in the same figure: all a `href` or a `url(…)` may be. */
const OWN_REFERENCE = /^#[A-Za-z0-9_-]+$/;
const OWN_URL = /^url\(#[A-Za-z0-9_-]+\)$/;
const XMLNS_SPACE = "http://www.w3.org/2000/xmlns/";
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/** Whether an attribute is one the engine writes on this element, with a value that points nowhere but the figure. */
function attributeIsWritten(attribute: Attr, allowed: readonly string[], isRoot: boolean): boolean {
  // The namespace the document declares, on the figure itself and nowhere else.
  if (attribute.namespaceURI === XMLNS_SPACE) return isRoot && attribute.name === "xmlns" && attribute.value === SVG_SPACE;
  if (attribute.namespaceURI !== null || !allowed.includes(attribute.name)) return false;
  const value = attribute.value;
  if (attribute.name === "href") return OWN_REFERENCE.test(value);
  if (attribute.name === "style") return isRoot && value === FIGURE_STYLE;
  if (attribute.name === "data-timeline") return isRoot;
  if (/url\(|[a-z]+:/i.test(value) && attribute.name !== "aria-label" && attribute.name !== "font-family") return OWN_URL.test(value);
  return true;
}

/** Whether everything under `element` is what the engine writes: its elements, its attributes, and text in `text`. */
function isWritten(element: Element, isRoot: boolean): boolean {
  const allowed = WRITTEN[element.localName];
  if (allowed === undefined || !Object.hasOwn(WRITTEN, element.localName) || element.namespaceURI !== SVG_SPACE || element.prefix !== null) return false;
  for (const attribute of element.attributes) if (!attributeIsWritten(attribute, allowed, isRoot)) return false;
  for (const child of element.childNodes) {
    if (child.nodeType === ELEMENT_NODE) {
      if (!isWritten(child as Element, false)) return false;
    } else if (child.nodeType !== TEXT_NODE || (element.localName !== "text" && (child.nodeValue ?? "").trim() !== "")) {
      // A comment, a processing instruction, a CDATA section, or text where the engine writes none.
      return false;
    }
  }
  return true;
}

/**
 * The SVG text as an element, or nothing unless it is exactly the kind of SVG the engine writes. It is read as
 * XML: markup only a forgiving HTML reader would accept is refused, as is a document type, a processing
 * instruction, an element of any other namespace, an element or an attribute the engine never writes, a style
 * sheet, and a reference to anything outside the figure. Nothing is ever taken out to make the rest pass.
 */
function parseSvg(text: string): SVGSVGElement | undefined {
  if (text.includes("<!") || text.includes("<?")) return undefined;
  const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = parsed.documentElement;
  if (parsed.doctype !== null || parsed.childNodes.length !== 1) return undefined;
  if (root.localName !== "svg" || parsed.getElementsByTagName("parsererror").length > 0) return undefined;
  if (!isWritten(root, true)) return undefined;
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

/** How far along a move is at `part` of its time: slow to start and slow to stop. */
function eased(part: number): number {
  const p = Math.max(0, Math.min(1, part));
  return p * p * (3 - 2 * p);
}

export function mount(element: Element, figure: Mountable, options: MountOptions = {}): Player | undefined {
  // A result of the engine, as an object: text is never taken for one.
  if (typeof figure !== "object" || figure === null || typeof figure.svg !== "string") return undefined;
  const svg = parseSvg(figure.svg);
  if (svg === undefined) return undefined;
  const frame = typeof figure.frame === "function" ? figure.frame : undefined;
  // Where a 3D figure is first seen from; without it, or without the engine to draw it again, nothing turns.
  const home = frame !== undefined && figure.view ? [num(figure.view.azimuth), num(figure.view.elevation)] : undefined;
  let timeline: unknown = figure.timeline;
  if (timeline === undefined) {
    try {
      timeline = JSON.parse(svg.getAttribute("data-timeline") ?? "null");
    } catch {
      timeline = undefined;
    }
  }
  svg.removeAttribute("data-timeline");
  const steps = readSteps(timeline);
  const init = listOf((timeline as { init?: unknown } | null)?.init).slice(0, MOST_INIT).filter(Array.isArray) as unknown[][];
  const ink = ((timeline as { ink?: unknown } | null)?.ink ?? {}) as Record<string, unknown>;
  const colour = (name: string, fallback: string): string => (typeof ink[name] === "string" && COLOUR.test(ink[name]) ? ink[name] : fallback);

  // Everything a step can name, by its key. A key from the timeline is only ever looked up here.
  const marked = new Map<string, SVGElement[]>();
  const adopt = (): void => {
    marked.clear();
    for (const found of svg.querySelectorAll<SVGElement>("[data-k]")) {
      const key = found.getAttribute("data-k") ?? "";
      marked.set(key, [...(marked.get(key) ?? []), found]);
      // The SVG came as it stands after its last step; from here on the styles set below say how it stands.
      if (found.localName === "g") for (const name of ["opacity", "transform", "display"]) found.removeAttribute(name);
    }
  };
  adopt();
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
  // A 3D figure's camera: where the steps or a hand have put it, and where it is shown on the way there.
  let camera = home ?? [0, 0];
  let seen = camera;
  let sweeping = 0;
  let waiting = 0;
  // Without motion, or when asked not to play, nothing starts by itself.
  let started = !auto;
  let mounted = false;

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
  if (options.controls !== false && steps.length > 0) {
    const bar = document.createElement("div");
    bar.style.cssText = `display:flex;gap:8px;align-items:center;padding:8px 2px 0;border-color:${colour("line", "currentColor")}`;
    bar.append(caption, count, back, next, again);
    wrap.append(bar);
  }

  /**
   * A 3D figure drawn again: as it stands after `played` steps, from where the camera is shown. What the engine
   * answers with is read as strictly as the first SVG was, and everything in it stands as the steps so far left it.
   */
  const redraw = (played: number = current + 1, holding: boolean = false): void => {
    if (frame === undefined || gone()) return;
    const fresh = parseSvg(String(frame(played, home ? seen[0]! : NaN, home ? seen[1]! : NaN, holding)));
    if (fresh === undefined) return;
    for (const name of ["width", "height", "viewBox"]) svg.setAttribute(name, fresh.getAttribute(name) ?? "");
    svg.replaceChildren(...fresh.childNodes);
    adopt();
    for (const key of marked.keys()) paint(key);
  };
  /**
   * Whether the figure has been taken out of the page without `destroy` being called. Everything that would go on
   * by itself stops then: nothing is drawn, timed or asked for a frame for a figure nobody can see.
   */
  const gone = (): boolean => {
    if (!mounted || wrap.isConnected) return false;
    mounted = false;
    stop();
    cancelAnimationFrame(waiting);
    watcher.disconnect();
    return true;
  };
  const stop = (): void => {
    clearTimeout(timer);
    for (const animation of running) animation.cancel();
    running = [];
    if (sweeping === 0) return;
    // A move cut short is where it was going.
    cancelAnimationFrame(sweeping);
    sweeping = 0;
    seen = camera;
    redraw();
  };
  /**
   * Plays a step's SCENE and CAMERA actions: the figure is drawn again every frame, its solids part-way to where
   * the step leaves them and its camera part-way round, the short way.
   */
  const sweep = (actions: Action[], from: number[]): void => {
    const to = camera;
    const round = ((to[0]! - from[0]! + 540) % 360) - 180;
    const began = performance.now();
    const tick = (now: number): void => {
      if (gone()) return;
      let played = current + 1;
      let busy = false;
      for (const action of actions) {
        const part = (now - began - time(action[2])) / Math.max(1, time(action[3]));
        if (part < 1) busy = true;
        if (action[0] === SCENE) played = current + eased(part);
        else seen = [from[0]! + round * eased(part), from[1]! + (to[1]! - from[1]!) * eased(part)];
      }
      if (!busy) seen = camera;
      redraw(played, busy);
      sweeping = busy ? requestAnimationFrame(tick) : 0;
    };
    sweeping = requestAnimationFrame(tick);
  };
  /** Turns a 3D figure by hand; while it is `held` its labels keep their sides, and one frame is drawn at most. */
  const turn = (azimuth: number, elevation: number, held: boolean): void => {
    if (home === undefined || !Number.isFinite(azimuth) || !Number.isFinite(elevation)) return;
    stop();
    auto = false;
    camera = seen = [((azimuth % 360) + 360) % 360, Math.max(-MOST_ELEVATION, Math.min(MOST_ELEVATION, elevation))];
    cancelAnimationFrame(waiting);
    waiting = requestAnimationFrame(() => redraw(current + 1, held));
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
    const duration = time(action[3]);
    if (still || duration <= 0) return;
    for (const one of marked.get(String(key)) ?? []) {
      running.push(one.animate(frames, { duration, delay: time(action[2]), easing, fill: "backwards", ...more }));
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
    if (action[0] === POSE && action.length >= 12 && action.length <= MOST_POSE) {
      const state = stateOf(key);
      const frames: Keyframe[] = [];
      if (!action[4]) frames.push({ transform: state.t || restOf(action) });
      for (let at = 7; at + 4 < action.length; at += 5) frames.push({ transform: transformOf(action, at) });
      if (moving) animate(key, frames, action, action[4] ? EASE.arrive : EASE.move);
      state.t = String(frames[frames.length - 1]?.transform ?? "");
      paint(key);
    }
    if (action[0] === CAMERA && home !== undefined) camera = [num(action[4]), num(action[5])];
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
    // The camera is back where the figure was first seen from, and the steps up to this one turn it from there.
    if (home !== undefined && steps.some((one) => one.a.some((action) => action[0] === CAMERA))) camera = home;
    states.clear();
    for (const key of marked.keys()) stateOf(key);
    for (const [key, opacity] of init) stateOf(String(key)).o = num(opacity);
    current = Math.max(-1, Math.min(steps.length - 1, Math.round(num(step)) - 1));
    for (let k = 0; k <= current; k++) for (const action of steps[k]!.a) perform(action, false);
    seen = camera;
    if (frame === undefined) for (const key of marked.keys()) paint(key);
    else redraw();
    tell();
  };
  const queue = (): void => {
    clearTimeout(timer);
    if (gone()) return;
    const step = steps[current];
    if (!auto || !onScreen || step === undefined || current >= steps.length - 1) return;
    const hold = Math.min(HOLD.most, HOLD.base + step.c.length * HOLD.perLetter);
    timer = window.setTimeout(() => player.next(), step.d + hold);
  };
  const play = (): void => {
    if (gone() || current >= steps.length - 1) return;
    // Whatever was still moving is where it was going: the styles already say so.
    stop();
    current += 1;
    const from = seen;
    for (const action of steps[current]!.a) perform(action, true);
    const scenic = steps[current]!.a.filter((action) => action[0] === SCENE || action[0] === CAMERA);
    if (still) seen = camera;
    if (frame !== undefined && scenic.length > 0) {
      if (still) redraw();
      else sweep(scenic, from);
    }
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
      if (home !== undefined) camera = home;
      go(0);
      play();
    },
    go: (step) => leave(() => go(step)),
    turnTo: (azimuth, elevation) => turn(azimuth, elevation, false),
    destroy: () => {
      mounted = false;
      stop();
      cancelAnimationFrame(waiting);
      watcher.disconnect();
      wrap.remove();
    },
  };

  wrap.addEventListener("keydown", (event) => {
    if (event.target !== wrap) return;
    const by = TURN_KEYS[event.key];
    // Left and right step through a figure that has steps; with Shift, or in one that has none, they turn it.
    const turns = home !== undefined && by !== undefined && (event.shiftKey || steps.length === 0 || by[0] === 0);
    if (turns) turn(camera[0]! + by[0], camera[1]! + by[1], false);
    else if (event.key === "ArrowRight") leave(() => player.next());
    else if (event.key === "ArrowLeft") leave(() => player.back());
    else if (event.key === "Home") player.replay();
    else return;
    event.preventDefault();
  });
  if (home !== undefined) {
    let grip: number[] | undefined;
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-roledescription", "3D figure");
    wrap.setAttribute("aria-label", `${svg.getAttribute("aria-label") ?? "Figure"}. Drag, or use the arrow keys, to turn it; Home puts it back.`);
    svg.style.touchAction = "none";
    svg.style.cursor = "grab";
    svg.addEventListener("pointerdown", (event) => {
      grip = [event.clientX, event.clientY, camera[0]!, camera[1]!];
      svg.setPointerCapture(event.pointerId);
      svg.style.cursor = "grabbing";
    });
    svg.addEventListener("pointermove", (event) => {
      // Dragging right brings the far side round from the left, as if the solid were pushed by hand.
      if (grip) turn(grip[2]! - (event.clientX - grip[0]!) * DRAG_RATE, grip[3]! + (event.clientY - grip[1]!) * DRAG_RATE, true);
    });
    const release = (): void => {
      if (!grip) return;
      grip = undefined;
      svg.style.cursor = "grab";
      // Let go, the labels are placed afresh for the side the figure now shows.
      turn(camera[0]!, camera[1]!, false);
    };
    svg.addEventListener("pointerup", release);
    svg.addEventListener("pointercancel", release);
  }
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
  mounted = true;
  // Without motion the figure opens on its first step, there to be stepped through by hand.
  go(still ? 1 : 0);
  watcher.observe(wrap);
  return player;
}
