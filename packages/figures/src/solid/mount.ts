/**
 * Turning a 3D figure by hand: an optional runtime for a host that wants it. The figure is still a script-free
 * SVG; this redraws that SVG from a new camera when the learner drags or presses an arrow key, and puts it back
 * in the element. Nothing here is needed to show a figure, and nothing in a spec can ask for it.
 *
 * The package is built without the DOM's types, so the few members used are spelled out below; any element fits.
 */
import { Report } from "../report.ts";
import { readSpec } from "../spec.ts";
import { hashId, isPlainId } from "../svg.ts";
import { themeOf } from "../theme.ts";
import { renderSolid } from "./render.ts";
import type { Scene3 } from "./types.ts";

export interface TurnEvent {
  clientX: number;
  clientY: number;
  pointerId: number;
  key: string;
  preventDefault(): void;
}

export interface TurnHost {
  innerHTML: string;
  tabIndex: number;
  style: { touchAction: string; cursor: string };
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: TurnEvent) => void): void;
  removeEventListener(type: string, listener: (event: TurnEvent) => void): void;
  setPointerCapture?(pointerId: number): void;
}

export interface MountOptions {
  theme?: "light" | "dark";
  maxWidth?: number;
  id?: string;
}

export type Mounted =
  | {
      ok: true;
      /** Turns the figure to stand `azimuth` degrees round and `elevation` degrees up, and redraws it. */
      turnTo(azimuth: number, elevation: number): void;
      /** Back to the view the figure was first drawn from. */
      reset(): void;
      /** Stops listening; the figure stays as it was last drawn. */
      dispose(): void;
      /** How long the last redraw took to make its SVG, in milliseconds. */
      lastDrawMs(): number;
    }
  | { ok: false; errors: string[] };

/** Degrees turned for each pixel dragged, and for each press of an arrow key. */
const DRAG_RATE = 0.45;
const KEY_STEP = 10;
/** The camera stops short of straight above and straight below, where "round" has no meaning. */
const MOST_ELEVATION = 88;

type Frames = { request: (draw: () => void) => void };

/** Redraws at most once a frame where the host has frames, and at once where it has none (a test). */
function framesOf(): Frames {
  const schedule = (globalThis as { requestAnimationFrame?: (callback: () => void) => unknown }).requestAnimationFrame;
  if (typeof schedule !== "function") return { request: (draw) => draw() };
  let waiting = false;
  return {
    request: (draw) => {
      if (waiting) return;
      waiting = true;
      schedule(() => {
        waiting = false;
        draw();
      });
    },
  };
}

/**
 * Draws a 3D figure into `host` and lets it be turned: drag to turn it, arrow keys for the same from the keyboard,
 * Home to put it back. A spec that is not a 3D scene is refused; draw it with `renderFigure` instead.
 */
export function mountSolid(host: TurnHost, input: unknown, options: MountOptions = {}): Mounted {
  const report = new Report();
  const spec = readSpec(input, report);
  if (spec === undefined) return { ok: false, errors: report.errors };
  if (spec.type !== "solid") return { ok: false, errors: ['type: only a "solid" figure can be turned'] };
  const scene: Scene3 = spec;
  const theme = themeOf(options.theme === "dark" ? "dark" : "light");
  const width = options.maxWidth !== undefined && options.maxWidth > 0 ? options.maxWidth : 860;
  let id = options.id;
  if (id === undefined || !isPlainId(id)) id = hashId((typeof input === "string" ? input : JSON.stringify(input)) + theme.name);
  const figureId = id;

  let azimuth = scene.camera.azimuth;
  let elevation = scene.camera.elevation;
  let drawMs = 0;
  const draw = (): void => {
    const clock = (globalThis as { performance?: { now(): number } }).performance;
    const started = clock ? clock.now() : 0;
    const figure = renderSolid(scene, theme, figureId, width, new Report(), { azimuth, elevation });
    if (clock) drawMs = clock.now() - started;
    host.innerHTML = figure.svg;
  };
  const frames = framesOf();
  const turnTo = (toAzimuth: number, toElevation: number): void => {
    if (!Number.isFinite(toAzimuth) || !Number.isFinite(toElevation)) return;
    azimuth = ((toAzimuth % 360) + 360) % 360;
    elevation = Math.max(-MOST_ELEVATION, Math.min(MOST_ELEVATION, toElevation));
    frames.request(draw);
  };
  const reset = (): void => turnTo(scene.camera.azimuth, scene.camera.elevation);

  let dragging: { x: number; y: number; azimuth: number; elevation: number } | undefined;
  const onDown = (event: TurnEvent): void => {
    dragging = { x: event.clientX, y: event.clientY, azimuth, elevation };
    host.setPointerCapture?.(event.pointerId);
    host.style.cursor = "grabbing";
  };
  const onMove = (event: TurnEvent): void => {
    if (!dragging) return;
    // Dragging right brings the far side round from the left, as if the solid were pushed by hand.
    turnTo(dragging.azimuth - (event.clientX - dragging.x) * DRAG_RATE, dragging.elevation + (event.clientY - dragging.y) * DRAG_RATE);
  };
  const onUp = (): void => {
    dragging = undefined;
    host.style.cursor = "grab";
  };
  const onKey = (event: TurnEvent): void => {
    const turns: Record<string, [number, number]> = { ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, KEY_STEP], ArrowDown: [0, -KEY_STEP] };
    const turn = turns[event.key];
    if (turn) {
      event.preventDefault();
      turnTo(azimuth + turn[0], elevation + turn[1]);
    } else if (event.key === "Home" || event.key === "Escape") {
      event.preventDefault();
      reset();
    }
  };

  host.tabIndex = 0;
  host.setAttribute("role", "group");
  host.setAttribute("aria-roledescription", "3D figure");
  host.setAttribute("aria-label", `${scene.title || "Figure"}. Drag, or use the arrow keys, to turn it; Home puts it back.`);
  host.style.touchAction = "none";
  host.style.cursor = "grab";
  host.addEventListener("pointerdown", onDown);
  host.addEventListener("pointermove", onMove);
  host.addEventListener("pointerup", onUp);
  host.addEventListener("pointercancel", onUp);
  host.addEventListener("keydown", onKey);
  draw();

  const dispose = (): void => {
    host.removeEventListener("pointerdown", onDown);
    host.removeEventListener("pointermove", onMove);
    host.removeEventListener("pointerup", onUp);
    host.removeEventListener("pointercancel", onUp);
    host.removeEventListener("keydown", onKey);
  };
  return { ok: true, turnTo, reset, dispose, lastDrawMs: () => drawMs };
}
