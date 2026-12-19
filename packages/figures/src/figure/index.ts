/**
 * Illustrated figures from a JSON spec: the spec names parts, rough shapes and materials; the engine shades them,
 * places every label, and returns one SVG string. See README.md for the spec as a model is told to write it.
 */
export { renderFigure } from "./render.ts";
export type { PlacedLabel, RenderOptions, RenderResult } from "./render.ts";
export { parseFigure } from "./validate.ts";
export type { ParseResult } from "./validate.ts";
export { LIMITS } from "./types.ts";
export type { Figure, Flow, Part, Scene, Shape } from "./types.ts";
export { FLOW_COLOUR_NAMES, MATERIAL_NAMES, SHADE_NAMES, TEXTURE_NAMES } from "./materials.ts";
