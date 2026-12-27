import { pluginName, readWidget } from "./widget.ts";

export * from "./widget.ts";

/** Data that can cross the plugin process boundary. */
export type Data = null | boolean | number | string | Data[] | { [key: string]: Data };
/**
 * What a plugin and the app may ask of each other, by number. 2 adds figures that ask their plugin something and are kept
 * as they were left (`KindDescription.asks`), and one to start from a goal's page (`PluginManifest.start`). 3 adds
 * exercises that count, answered on a figure and graded by the plugin (`PluginManifest.exercises`).
 */
export const PLUGIN_CONTRACT = 3;
/** Those the app runs: a plugin written for an earlier one is as good as it was. */
export const PLUGIN_CONTRACTS = [1, 2, 3] as const;
export const PLUGIN_MESSAGE_BYTES = 64 * 1024;
export const INTERACTIVE_CHARS = 4000;

/** Where a plugin is asked to take part: the kind of place, not the page. */
export type PluginPlace = "plan" | "lesson" | "practice" | "tutor" | "grade" | "standing" | "read" | "research";

export interface ToolDescription {
  name: string;
  description: string;
  arguments: Record<string, "number" | "string" | "boolean">;
  /** May reveal an answer to a graded problem. */
  givesAnswer: boolean;
}

export interface KindDescription {
  name: string;
  help: string;
  tasks: string[];
  /** Its figure on the page may ask the plugin something (`ask`), and is kept as the learner left it (contract 2). */
  asks?: boolean;
  /** What a tutor and the writer of a lesson are told besides `help`: how a figure asks something that counts for nothing (contract 2). */
  asking?: string;
  /** What a tutor is told besides `help` while a figure of this kind is open beside it: how to point at it (contract 2). */
  beside?: string;
}

/** A reviewed package can contribute any subset of these capabilities. */
export interface PluginManifest {
  contract: (typeof PLUGIN_CONTRACTS)[number];
  id: string;
  title: string;
  subjects: string[];
  /** What it does for the learner, in a sentence, for the plugins' page. */
  about?: string;
  guidance?: string;
  facts?: boolean;
  checks?: boolean;
  tools?: ToolDescription[];
  kinds?: KindDescription[];
  /** A figure the learner can open from the page of a goal it is on for: a short name for the button, and the figure's block (contract 2). */
  start?: { label: string; block: string };
  /**
   * Exercises it sets for practice and checks, answered on a figure of `kind` and graded as its `task` (contract 3). It is
   * asked for them for a concept whose title holds one of `topics`, whole words, in a goal the plugin is on for.
   */
  exercises?: { kind: string; task: string; topics: string[] };
}

/** An exercise as a plugin sets it: what the learner sees, and apart from it what they mustn't see before they answer. */
export interface Exercise {
  /** The question, in a sentence or two. */
  ask: string;
  /** The figure it is answered on, as a block of the kind declared. It says nothing of the answer. */
  block: string;
  /** What `grade` is given back as its `description`: never sent to the page. */
  key: Data;
  /** The right answer, as the figure would give it. */
  answer: string;
  /** Why it is right; and a figure that shows it, if one does. */
  solution: string;
  solved?: string;
  /** From the least help to the most. */
  hints: string[];
  /** 1 routine, 2 standard, 3 challenging. */
  difficulty: number;
}

export type PluginRequest =
  /** What its code knows about what is asked (`text`, the end of the request): a small object, or null for nothing. */
  | { id: number; method: "facts"; place: PluginPlace; subject: string; text: string }
  /** What is wrong in a reply, for a person and a model to read: `{ ok: false, notes: ["Nf6 can't be played by White."] }`, or `{ ok: true }`. */
  | { id: number; method: "check"; place: PluginPlace; text: string }
  | { id: number; method: "tool"; name: string; args: Record<string, Data> }
  | { id: number; method: "read"; kind: string; text: string }
  /** The figure as a picture that stands on its own, and in words: `{ svg, words }`. Kept, and shown when the plugin isn't there. */
  | { id: number; method: "still"; kind: string; description: Data }
  /** Exercises about `topics` (those of its own that the concept's title holds), as an `Exercise[]`: `avoid` is the blocks of those the learner had. */
  | { id: number; method: "exercises"; kind: string; task: string; topics: string[]; count: number; difficulty: number; avoid: string[] }
  /** Whether an answer is right: `{ score, feedback }`, from 0 to 1 and in words. `description` is the exercise's key, `answer` what the figure gave. */
  | { id: number; method: "grade"; kind: string; description: Data; task: string; answer: Data }
  /** What its figure on the page asks, in the plugin's own form; the learner is waiting. */
  | { id: number; method: "ask"; kind: string; data: Data; extended?: true };

export type PluginReply = { id: number; result: Data } | { id: number; error: string };
export type PluginHandler = (request: PluginRequest) => Data | Promise<Data>;

export interface Point {
  x: number;
  y: number;
}

export interface Plane {
  title: string;
  point: Point;
  point2?: Point;
}

export const PLANE_MIN = -10;
export const PLANE_MAX = 10;

/** This format carries numerical data to a fixed renderer. It cannot provide HTML, SVG or scripts. */
export function readPlane(text: string): Plane | null {
  if (text.length > INTERACTIVE_CHARS) return null;
  const rows = new Map<string, string>();
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    const field = /^\s*(kind|title|point|point2)\s*:\s*(.+?)\s*$/.exec(line);
    if (!field || rows.has(field[1]!)) return null;
    rows.set(field[1]!, field[2]!);
  }
  const title = rows.get("title") ?? "Points on a plane";
  const point = readPoint(rows.get("point"));
  const point2 = readPoint(rows.get("point2"));
  if (rows.get("kind") !== "plane" || !point || title.length > 120 || (rows.has("point2") && !point2)) return null;
  return { title, point, ...(point2 ? { point2 } : {}) };
}

function readPoint(text: string | undefined): Point | null {
  const match = text?.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  return match ? readPointState({ x: Number(match[1]), y: Number(match[2]) }) : null;
}

export function readPointState(value: unknown): Point | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y } = value as Record<string, unknown>;
  return typeof x === "number" && typeof y === "number" &&
    Number.isFinite(x) && Number.isFinite(y) && x >= PLANE_MIN && x <= PLANE_MAX && y >= PLANE_MIN && y <= PLANE_MAX ? { x, y } : null;
}

export const PLANE_HELP = "A plane with one point or a line segment from two. Write kind: plane, title: followed by a title, point: x, y, and optionally point2: x, y. Each coordinate is between −10 and 10.";

export function planeWords({ title, point, point2 }: Plane): string {
  const first = `(${point.x}, ${point.y})`;
  return point2 ? `${title}. A line segment from ${first} to (${point2.x}, ${point2.y}).` : `${title}. A point at ${first}.`;
}

export function gradePoint(key: Point, answer: unknown): boolean {
  const point = readPointState(answer);
  return !!point && Math.hypot(point.x - key.x, point.y - key.y) <= 0.05;
}


/** An image for print and clients that cannot run the interactive frame. Text travels separately. */
export function planeStill({ point, point2 }: Plane): { svg: string; words: string } {
  const first = readPointState(point);
  const second = readPointState(point2);
  const coords = (p: Point) => [120 + 10 * p.x, 120 - 10 * p.y];
  const a = first ? coords(first) : [120, 120];
  const b = second ? coords(second) : null;
  const line = b ? `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#475fc2" stroke-width="2"/>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="white"/><path d="M20 120H220M120 20V220" stroke="#334155"/>${line}<circle cx="${a[0]}" cy="${a[1]}" r="5" fill="#008a99"/></svg>`;
  return { svg, words: planeWords({ title: "Points on a plane", point: first ?? { x: 0, y: 0 }, ...(second ? { point2: second } : {}) }) };
}

/** An `interactive` block in words, for a place that shows no picture of it (paper, a note): never the block's own rows. */
export function figureWords(block: string): string {
  const widget = readWidget(block);
  if (widget) return `${widget.title || "A figure"} (an interactive figure, made with the ${pluginName(widget.plugin)} plugin)`;
  const plane = readPlane(block);
  return plane ? planeWords(plane) : "A figure that can't be shown here.";
}
