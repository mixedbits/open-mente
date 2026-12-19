/**
 * How a lit surface is coloured. One light shines on every solid from the upper left and a little in front, the
 * side the 2D illustrations are lit from, and it turns with the camera: a picture is lit the same way whichever
 * way the solid is turned. A surface takes one of its material's tones by how squarely it faces that light.
 */
import { n1 } from "../svg.ts";
import type { Tones } from "../figure/materials.ts";
import { along, type Camera, dot, unit, type Vec3 } from "./vec.ts";

/** The direction light comes from, as parts of the picture's right, up and out-of-the-page. */
const LIGHT = { right: -0.45, up: 0.65, toward: 0.6 };

export function lightOf(camera: Camera): Vec3 {
  const mixed = along(along({ x: 0, y: 0, z: 0 }, camera.right, LIGHT.right), camera.up, LIGHT.up);
  return unit(along(mixed, camera.toward, LIGHT.toward));
}

/** Where on a ball's disc its highlight sits, as a part of its radius right and down from the centre. */
export const HIGHLIGHT = { x: LIGHT.right * 0.8, y: -LIGHT.up * 0.8 };

/** Light that reaches a face turned away from the lamp: bounced, so a far side is deep, never black. */
const AMBIENT = 0.3;

/** How brightly a surface with normal `normal` is lit, from 0 (turned away) to 1 (square to the light). */
export function brightness(normal: Vec3, light: Vec3): number {
  return AMBIENT + (1 - AMBIENT) * Math.max(0, dot(normal, light));
}

/**
 * How brightly a curved surface is lit where its normal is `normal`: as a flat one, with a soft glint where it
 * mirrors the light to the eye and a little less light where it turns away toward its outline. That is what makes
 * a cylinder read as round instead of as a band of colour.
 */
export function roundBrightness(normal: Vec3, light: Vec3, toward: Vec3): number {
  const mirror = unit(along(light, toward, 1));
  const glint = Math.max(0, dot(normal, mirror)) ** 12;
  const grazing = 1 - Math.max(0, dot(normal, toward));
  return brightness(normal, light) + 0.2 * glint - 0.14 * grazing * grazing;
}

type Rgb = [number, number, number];

const rgbCache = new Map<string, Rgb>();

function rgbOf(hex: string): Rgb {
  const known = rgbCache.get(hex);
  if (known) return known;
  const value = parseInt(hex.slice(1), 16);
  const rgb: Rgb = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  rgbCache.set(hex, rgb);
  return rgb;
}

function hexOf(rgb: Rgb): string {
  const value = (Math.round(rgb[0]) << 16) | (Math.round(rgb[1]) << 8) | Math.round(rgb[2]);
  return "#" + value.toString(16).padStart(6, "0");
}

export function mixHex(a: string, b: string, t: number): string {
  const from = rgbOf(a);
  const to = rgbOf(b);
  return hexOf([from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t]);
}

/** Where each tone of a material sits on the way from shadow to full light. */
const RAMP_STOPS = [0, 0.3, 0.6, 0.86, 1] as const;

/** The colour of a material lit `level` brightly (0 to 1): its tones, deep to palest, blended between neighbours. */
export function litColour(tones: Tones, level: number): string {
  const ramp = [tones.deep, tones.shade, tones.base, tones.light, tones.lighter];
  const clamped = Math.max(0, Math.min(1, level));
  for (let i = 1; i < RAMP_STOPS.length; i++) {
    if (clamped > RAMP_STOPS[i]!) continue;
    const low = RAMP_STOPS[i - 1]!;
    const t = (clamped - low) / (RAMP_STOPS[i]! - low);
    return mixHex(ramp[i - 1]!, ramp[i]!, t);
  }
  return tones.lighter;
}

function stop(offset: number, colour: string): string {
  return `<stop offset="${n1(offset * 100) + "%"}" stop-color="${colour}"/>`;
}

/**
 * The gradient of a ball of radius `r` pixels about `(cx, cy)`: the same highlight, body and rim as the 2D
 * `sphere` shade, given in the page's own units so that the pieces of a cut ball share one continuous shading.
 */
export function ballGradient(id: string, cx: number, cy: number, r: number, tones: Tones): string {
  return (
    `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n1(cx)}" cy="${n1(cy)}" r="${n1(r)}" ` +
    `fx="${n1(cx + HIGHLIGHT.x * r * 0.5)}" fy="${n1(cy + HIGHLIGHT.y * r * 0.5)}">` +
    `${stop(0, tones.lighter)}${stop(0.3, tones.light)}${stop(0.68, tones.base)}${stop(0.92, tones.shade)}${stop(1, tones.deep)}</radialGradient>`
  );
}

/** A gradient along the line from `(x1, y1)` to `(x2, y2)` through `colours`, evenly spaced. */
export function lineGradient(id: string, x1: number, y1: number, x2: number, y2: number, colours: readonly string[]): string {
  let stops = "";
  colours.forEach((colour, i) => {
    stops += stop(i / (colours.length - 1), colour);
  });
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n1(x1)}" y1="${n1(y1)}" x2="${n1(x2)}" y2="${n1(y2)}">${stops}</linearGradient>`;
}
