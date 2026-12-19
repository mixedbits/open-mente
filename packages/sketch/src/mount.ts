import { FONT, inkOf, LIGHT, renderSvg, type RenderOptions } from "./render.ts";
import { cssTransform, plan, type State, type StepPlan } from "./timeline.ts";
import type { Scene } from "./types.ts";
import { turnThree } from "./views.ts";

/**
 * A sketch drawn into a page and set moving: the first frame is `renderSvg`'s string, then each step's keyframes
 * go to the browser's Web Animations. No framework: the host gives an element and gets back how to step, replay and
 * remove it, so React, another app or a sealed frame can all use it.
 */

export interface MountOptions extends RenderOptions {
  /** Defaults to the reader's `prefers-reduced-motion`: each step is shown as it ends, without motion. */
  reducedMotion?: boolean;
  /** Called when a step starts. */
  onStep?: (step: number) => void;
}

export interface Mounted {
  readonly steps: number;
  readonly captions: string[];
  step(): number;
  /** Plays a step from its start. */
  go(step: number): void;
  /** Shows a step as it ends, without motion (for going back). */
  show(step: number): void;
  replay(): void;
  dispose(): void;
}

/** Every motion's easing: starts gently and settles softly, a touch longer than it speeds up. */
const EASING = "cubic-bezier(0.45, 0, 0.25, 1)";

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function mount(host: Element, scene: Scene, options: MountOptions = {}): Mounted {
  const plans: StepPlan[] = plan(scene);
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  // The markup is built by renderSvg from numbers and escaped labels only.
  host.innerHTML = renderSvg(scene, plans[0]?.start ?? new Map(), options);
  const elements = new Map<string, SVGGElement>();
  for (const el of host.querySelectorAll<SVGGElement>("g[data-k]")) elements.set(el.dataset.k ?? "", el);

  let current = 0;
  let running: Animation[] = [];
  let visible = typeof IntersectionObserver !== "function";
  let started = false;
  let disposed = false;
  const three = scene.three;
  const palette = { ...LIGHT, ...options.palette };
  const turning = three && turnThree(host, three, scene.width, scene.height, palette, options.font ?? FONT, reduced, () => visible, inkOf(options));

  function setStates(states: ReadonlyMap<string, State>): void {
    for (const [name, el] of elements) {
      const s = states.get(name);
      if (!s) continue;
      el.style.transform = cssTransform(s);
      el.style.opacity = String(s.opacity);
      for (const part of el.querySelectorAll<SVGElement>(".sk-d, .sk-h")) {
        part.style.strokeDasharray = "";
        part.style.strokeDashoffset = "";
        part.style.opacity = "";
      }
    }
  }

  function stop(): void {
    for (const a of running) a.cancel();
    running = [];
  }

  function targets(name: string, part: "item" | "stroke" | "head"): Element[] {
    const el = elements.get(name);
    if (!el) return [];
    if (part === "item") return [el];
    return [...el.querySelectorAll(part === "stroke" ? ".sk-d" : ".sk-h")];
  }

  function play(step: number): void {
    const p = plans[step];
    if (!p || disposed) return;
    stop();
    current = step;
    options.onStep?.(step);
    turning?.orbit();
    setStates(p.start);
    if (reduced || !p.tracks.length) return setStates(p.end);
    for (const t of p.tracks) {
      for (const el of targets(t.name, t.part)) {
        const fill = t.part === "item" ? "forwards" : "both";
        running.push(el.animate(t.frames as Keyframe[], { delay: t.delay * 1000, duration: Math.max(1, t.dur * 1000), fill, easing: EASING }));
      }
    }
    if (!visible) for (const a of running) a.pause();
    const batch = running;
    // Once the step has played, its end is set plainly and the animations let go.
    void Promise.all(batch.map((a) => a.finished))
      .then(() => {
        if (running !== batch) return;
        stop();
        setStates(p.end);
      })
      .catch(() => {});
  }

  const observer =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          visible = entries.some((e) => e.isIntersecting);
          if (visible && !started) {
            started = true;
            play(0);
          } else for (const a of running) visible ? a.play() : a.pause();
        })
      : undefined;
  if (observer) observer.observe(host);
  else {
    started = true;
    play(0);
  }

  return {
    steps: plans.length,
    captions: plans.map((p) => p.caption),
    step: () => current,
    go(step) {
      started = true;
      play(Math.max(0, Math.min(plans.length - 1, step)));
    },
    show(step) {
      started = true;
      const p = plans[Math.max(0, Math.min(plans.length - 1, step))];
      if (!p) return;
      stop();
      current = plans.indexOf(p);
      options.onStep?.(current);
      setStates(p.end);
    },
    replay: () => play(current),
    dispose() {
      disposed = true;
      stop();
      turning?.stop();
      observer?.disconnect();
      host.textContent = "";
    },
  };
}
