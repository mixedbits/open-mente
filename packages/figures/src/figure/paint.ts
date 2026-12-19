/**
 * The shared paint of a figure: the gradients that shade a material and the patterns that give it a texture. Each
 * is written into the SVG's `<defs>` once, the first time a part needs it, under an id the engine makes up.
 */
import { seededRandom } from "./geometry.ts";
import { n1 } from "../svg.ts";
import type { ShadeName, TextureName, Tones } from "./materials.ts";

/**
 * The `<defs>` an illustration adds to its figure. Asking twice for the same key gives the same id and writes nothing
 * new. Ids are the figure's id and a number in base 36 (`f1x2-1`, `f1x2-2`…); the count stays far below the four
 * characters a named definition such as `-card` has, so the two never meet.
 */
export class Defs {
  private readonly prefix: string;
  private readonly idByKey = new Map<string, string>();
  private readonly markup: string[] = [];
  private count = 0;

  constructor(figureId: string) {
    this.prefix = `${figureId}-`;
  }

  /** A fresh id, for something used once. */
  nextId(): string {
    this.count++;
    return `${this.prefix}${this.count.toString(36)}`;
  }

  add(markup: string): void {
    this.markup.push(markup);
  }

  /** The id of the shared definition named `key`, built by `build` the first time it is asked for. */
  shared(key: string, build: (id: string) => string): string {
    const known = this.idByKey.get(key);
    if (known) return known;
    const id = this.nextId();
    this.idByKey.set(key, id);
    this.markup.push(build(id));
    return id;
  }

  toString(): string {
    if (this.markup.length === 0) return "";
    return `<defs>${this.markup.join("")}</defs>`;
  }
}

function stop(offset: number, colour: string): string {
  return `<stop offset="${n1(offset)}" stop-color="${colour}"/>`;
}

/**
 * The gradient that shades a body. Light comes from the upper left in every figure, so the bright spot of a round
 * thing and the pale end of a soft one are always on that side.
 */
export function shadeGradient(id: string, shade: ShadeName, tones: Tones): string {
  switch (shade) {
    case "round":
      return `<radialGradient id="${id}" cx="0.36" cy="0.3" r="0.85">${stop(0, tones.light)}${stop(0.55, tones.base)}${stop(1, tones.shade)}</radialGradient>`;
    case "sphere":
      return (
        `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5" fx="0.33" fy="0.28">` +
        `${stop(0, tones.lighter)}${stop(0.3, tones.light)}${stop(0.68, tones.base)}${stop(0.92, tones.shade)}${stop(1, tones.deep)}</radialGradient>`
      );
    case "glow":
      return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.62">${stop(0, tones.hot)}${stop(0.5, tones.base)}${stop(1, tones.deep)}</radialGradient>`;
    case "soft":
    case "flat":
      return `<linearGradient id="${id}" x1="0" y1="0" x2="0.25" y2="1">${stop(0, tones.light)}${stop(0.5, tones.base)}${stop(1, tones.shade)}</linearGradient>`;
  }
}

function pattern(id: string, width: number, height: number, content: string): string {
  return `<pattern id="${id}" width="${width}" height="${height}" patternUnits="userSpaceOnUse">${content}</pattern>`;
}

function dots(size: number, count: number, minRadius: number, maxRadius: number, tones: Tones, seed: number): string {
  const random = seededRandom(seed);
  let content = "";
  for (let k = 0; k < count; k++) {
    // Kept clear of the tile's edge so no dot is cut where tiles meet.
    const x = maxRadius + random() * (size - 2 * maxRadius);
    const y = maxRadius + random() * (size - 2 * maxRadius);
    const radius = minRadius + random() * (maxRadius - minRadius);
    const dark = k % 3 !== 0;
    const colour = dark ? tones.deep : tones.lighter;
    const opacity = dark ? 0.4 : 0.55;
    content += `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(radius)}" fill="${colour}" opacity="${opacity}"/>`;
  }
  return content;
}

function speckles(size: number, count: number, tones: Tones, seed: number): string {
  const random = seededRandom(seed);
  let content = "";
  for (let k = 0; k < count; k++) {
    const x = 5 + random() * (size - 10);
    const y = 5 + random() * (size - 10);
    const rx = 1.4 + random() * 2.6;
    const ry = rx * (0.45 + random() * 0.4);
    const turn = Math.round(random() * 180);
    const dark = k % 2 === 0;
    const colour = dark ? tones.deep : tones.lighter;
    const opacity = dark ? 0.3 : 0.45;
    content += `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(rx)}" ry="${n1(ry)}" transform="rotate(${turn} ${n1(x)} ${n1(y)})" fill="${colour}" opacity="${opacity}"/>`;
  }
  return content;
}

function bubbles(size: number, count: number, tones: Tones, seed: number): string {
  const random = seededRandom(seed);
  let content = "";
  for (let k = 0; k < count; k++) {
    const x = 5 + random() * (size - 10);
    const y = 5 + random() * (size - 10);
    const radius = 1.2 + random() * 2.4;
    content += `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(radius)}" fill="${tones.hot}" opacity="0.35"/>`;
  }
  return content;
}

/** A light texture laid over a material's shading. Each tile repeats without a seam. */
export function texturePattern(id: string, texture: TextureName, tones: Tones): string {
  switch (texture) {
    case "strata":
      return pattern(
        id,
        96,
        30,
        `<path d="M0 7C24 3 60 11 96 7" fill="none" stroke="${tones.deep}" stroke-width="0.9" opacity="0.4"/>` +
          `<path d="M0 17C30 21 70 14 96 17" fill="none" stroke="${tones.lighter}" stroke-width="1.2" opacity="0.5"/>` +
          `<path d="M0 25C20 23 50 28 96 25" fill="none" stroke="${tones.deep}" stroke-width="0.7" opacity="0.3"/>`,
      );
    case "stipple":
      return pattern(id, 44, 44, dots(44, 16, 0.6, 1.4, tones, 7));
    case "speckle":
      return pattern(id, 52, 52, speckles(52, 9, tones, 11));
    case "bubbles":
      return pattern(id, 46, 46, bubbles(46, 6, tones, 5));
    case "ripples":
      return pattern(
        id,
        64,
        28,
        `<path d="M6 8q6-4 12 0t12 0" fill="none" stroke="${tones.lighter}" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>` +
          `<path d="M36 21q5-3.5 10 0t10 0" fill="none" stroke="${tones.lighter}" stroke-width="1.1" stroke-linecap="round" opacity="0.55"/>`,
      );
    case "cells":
      return pattern(
        id,
        26,
        22,
        `<path d="M1 1h24v10h-24zM-12 12h24v10h-24zM14 12h24v10h-24z" fill="none" stroke="${tones.deep}" stroke-width="0.8" stroke-linejoin="round" opacity="0.35"/>`,
      );
    case "hatch":
      return pattern(id, 8, 8, `<path d="M-2 2l4-4M0 8l8-8M6 10l4-4" stroke="${tones.deep}" stroke-width="0.8" opacity="0.4"/>`);
    case "none":
      return "";
  }
}
