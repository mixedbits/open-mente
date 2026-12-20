import { createHash } from "node:crypto";
import type { Drawn } from "../draw/drawings.ts";
import { geometryIn } from "../draw/geometry.ts";
import { geometryBlocks } from "../draw/geometry-blocks.ts";
import { figureBlocks, figureIn } from "../draw/figure.ts";
import { sketchBlocks, sketchIn } from "../draw/sketch.ts";

/**
 * A figure of a question, drawn for the phone, with the statements it was drawn from (how the page finds it). `sketch`:
 * it is a sketch's still (SK2), not a geometry figure; `figure`: a figure block's still (FE4).
 */
export type PhoneFigure = Drawn & { block: string; sketch?: true; figure?: true; /** Names the still, so the phone needn't be sent it again (FE4). */ id: string };

/** A still the phone already has, named only: it keeps the pictures it was sent and shows that one again. */
export type KeptFigure = { id: string; kept: true };

/** The width a figure is laid out to for the phone: under 560 its labels go in a numbered key, readable on a narrow screen. */
const PHONE_FIGURE_WIDTH = 480;

/**
 * The largest figure still sent to the phone, in characters of SVG: a typical one is under 60,000; a very large one
 * (a forest of trees, solids turned from many profiles) is 2,000,000, which every poll would carry again. The phone
 * says such a figure is shown on the computer.
 */
export const PHONE_FIGURE_CHARS = 400_000;

/** A short name for a still: the same picture has the same name, poll after poll. */
const idOf = (kind: string, block: string) => createHash("sha256").update(`${kind}\n${block}`).digest("hex").slice(0, 16);

/** The most figures a question sends: a problem gives one; the rest are shown as written. */
export const FIGURES_MAX = 3;
/**
 * The phone's stills, drawn once and kept by what was drawn (a block's kind and its hash), the least recently asked
 * for let go first (FE4). Kept too: that a block can't be drawn (null) or is too large to send ("large"), so asking
 * again draws nothing. Bounded by count and by the SVG kept: a link's questions number a few dozen, a practice page's
 * at most a hundred or so, and a still is at most `PHONE_FIGURE_CHARS`.
 */
export class StillCache {
  readonly #kept = new Map<string, Drawn | "large" | null>();
  readonly #most: number;
  readonly #mostChars: number;
  #chars = 0;

  constructor(most: number, mostChars: number) {
    this.#most = most;
    this.#mostChars = mostChars;
  }

  has(key: string): boolean {
    return this.#kept.has(key);
  }

  /** What was kept for a key, now the most recently asked for; undefined when nothing is. */
  get(key: string): Drawn | "large" | null | undefined {
    if (!this.#kept.has(key)) return undefined;
    const value = this.#kept.get(key)!;
    this.#kept.delete(key);
    this.#kept.set(key, value);
    return value;
  }

  set(key: string, value: Drawn | "large" | null): void {
    this.#forget(key);
    this.#kept.set(key, value);
    this.#chars += charsOf(value);
    while (this.#kept.size > this.#most || this.#chars > this.#mostChars) {
      const oldest = this.#kept.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      this.#forget(oldest);
    }
  }

  #forget(key: string): void {
    if (!this.#kept.has(key)) return;
    this.#chars -= charsOf(this.#kept.get(key)!);
    this.#kept.delete(key);
  }
}

const charsOf = (value: Drawn | "large" | null) => (value && value !== "large" ? value.svg.length : 0);

/** The stills kept: 600 blocks, and 40,000,000 characters of SVG (a hundred stills at the largest). */
const stills = new StillCache(600, 40_000_000);
let draws = 0;

/** How many blocks have been drawn for the phone so far (for tests: a poll of kept stills draws none). */
export const drawsMade = () => draws;

/** A block drawn for the phone, or what was kept for it: its still, "large", or null when it can't be drawn. */
function stillOf(kind: string, block: string, draw: () => Drawn | null, limit = Number.POSITIVE_INFINITY): Drawn | "large" | null {
  const key = idOf(kind, block);
  const kept = stills.get(key);
  if (kept !== undefined) return kept;
  draws++;
  const drawn = draw();
  const value = drawn && drawn.svg.length > limit ? "large" : drawn;
  stills.set(key, value);
  return value;
}

/**
 * The geometry figures, sketches and figure blocks in a question's prompt, drawn here (GM2, SK2, FE4): the phone page
 * has no gateway to ask, so they go to it with the question, encrypted like the rest of it. A block that can't be
 * drawn is left out, and the phone shows it as written. The SVG is the gateway's own drawing: nothing of the block is
 * in it but cleaned, escaped labels. Each block is drawn once and kept: the phone asks every few seconds.
 */
export function phoneFigures(prompt: string): PhoneFigure[] {
  const figures: PhoneFigure[] = [];
  const add = (kind: "geometry" | "sketch" | "figure", block: string, drawn: Drawn | "large" | null) => {
    if (!drawn || drawn === "large") return;
    figures.push({ block, ...drawn, ...(kind === "sketch" ? { sketch: true as const } : {}), ...(kind === "figure" ? { figure: true as const } : {}), id: idOf(kind, block) });
  };
  for (const written of geometryBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block)) continue;
    add("geometry", block, stillOf("geometry", block, () => geometryIn(block)));
  }
  // Sketches (SK2) as they end: nothing moves on the phone.
  for (const written of sketchBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block && f.sketch)) continue;
    add("sketch", block, stillOf("sketch", block, () => sketchIn(block)));
  }
  // Figures (FE4) as they end, light, as the page around them is; none too large to send.
  for (const written of figureBlocks(prompt)) {
    if (figures.length >= FIGURES_MAX) break;
    const block = written.trim();
    if (figures.some((f) => f.block === block && f.figure)) continue;
    add("figure", block, stillOf("figure", block, () => figureIn(block, { maxWidth: PHONE_FIGURE_WIDTH }), PHONE_FIGURE_CHARS));
  }
  return figures;
}


/**
 * A question's figures as sent to the phone this time: each it already has (`has`, the names it says it keeps) is
 * named only, so an unchanged still isn't sent again with every poll.
 */
export function figuresFor(prompt: string, has: ReadonlySet<string>): (PhoneFigure | KeptFigure)[] {
  return phoneFigures(prompt).map((f) => (has.has(f.id) ? { id: f.id, kept: true as const } : f));
}
