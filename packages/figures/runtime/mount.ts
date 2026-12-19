/**
 * `mount(element, figure, options)`: shows a figure in a page, plays its steps and lets a 3D one be turned. The
 * figure is what `renderFigure` answered with, its SVG as text, or a spec, which is drawn here first. This is
 * `runtime/player.ts` with the engine at hand; a page that only ever has results can load the player alone.
 */
import { renderFigure, type RenderOptions } from "../src/index.ts";
import { mount as play, type Mountable, type MountOptions as PlayOptions, type Player } from "./player.ts";

export type { Mountable, Player } from "./player.ts";

/** How to play a figure and, when it is given as a spec, how to draw it. */
export type MountOptions = PlayOptions & Pick<RenderOptions, "theme" | "maxWidth" | "id">;

function isResult(figure: unknown): figure is Mountable {
  return typeof figure === "object" && figure !== null && typeof (figure as { svg?: unknown }).svg === "string";
}

function isSvgText(figure: unknown): figure is string {
  return typeof figure === "string" && figure.trimStart().startsWith("<");
}

/** Nothing is mounted, and nothing is answered, when the spec is refused or the SVG is not one the engine wrote. */
export function mount(element: Element, figure: unknown, options: MountOptions = {}): Player | undefined {
  if (isResult(figure) || isSvgText(figure)) return play(element, figure, options);
  const result = renderFigure(figure, options);
  if (!result.ok) return undefined;
  return play(element, result, options);
}
