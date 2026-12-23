/**
 * A figure of a plugin's in a text (a widget): an `interactive` block whose first row names the plugin and its kind,
 * `kind: chess.board`. The name stands in the text itself, so the app can say which plugin a figure needs when the
 * plugin is off, gone or was never here. The other rows are the plugin's to read, but for `title`.
 */
export interface Widget {
  plugin: string;
  kind: string;
  /** What it shows, in the writer's words; empty when it wasn't said. */
  title: string;
}

export const WIDGET_CHARS = 4000;
const KIND = /^\s*kind\s*:\s*([a-z][a-z0-9-]{0,47})\.([a-z][a-z0-9-]{0,47})\s*$/i;
/** How many of a block's rows are looked through for the two the app reads. */
const HEAD_ROWS = 12;

/** The widget a block asks for, or nothing when it names none. A writer may put the title first, or a capital in the name. */
export function readWidget(block: string): Widget | null {
  if (block.length > WIDGET_CHARS) return null;
  const rows = block.trim().split(/\r?\n/, HEAD_ROWS).filter((row) => row.length <= 400);
  const named = rows.map((row) => KIND.exec(row)).find((found) => found !== null);
  if (!named) return null;
  const titled = rows.map((row) => /^\s*title\s*:/i.exec(row)?.[0].length).findIndex((length) => length !== undefined);
  const title = titled < 0 ? "" : rows[titled]!.slice(rows[titled]!.indexOf(":") + 1);
  return { plugin: named[1]!.toLowerCase(), kind: named[2]!.toLowerCase(), title: title.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, "").trim().slice(0, 120) };
}

/**
 * A text without an `interactive` block left open at its end, and whether there was one: a reply still being written, or
 * cut off. Its rows are not for reading.
 */
export function withoutOpenFigure(text: string): { text: string; open: boolean } {
  const at = text.lastIndexOf("```interactive");
  const starts = at === 0 || text[at - 1] === "\n";
  if (at < 0 || !starts || text.indexOf("```", at + 3) >= 0 || !/^[ \t\r]*(?:\n|$)/.test(text.slice(at + 14, at + 60))) return { text, open: false };
  return { text: text.slice(0, at), open: true };
}

/** A plugin's name as a person reads it, from its id, for one the app knows nothing else of: `music-theory`, Music theory. */
export function pluginName(id: string): string {
  const words = id.replaceAll("-", " ");
  return words[0]!.toUpperCase() + words.slice(1);
}

/**
 * How a widget is: its plugin is here and on, is turned off, isn't here, or couldn't draw it. Except when on, the
 * learner is told, so that a figure standing still is never a riddle.
 */
export type WidgetState = "on" | "off" | "missing" | "failed";

export interface WidgetView {
  state: WidgetState;
  /** The plugin's id, and its name for a person. */
  plugin: string;
  name: string;
  title: string;
  /** The picture kept of it, and what it shows in words, when the plugin has drawn it once. */
  svg: string | null;
  words: string;
  /** Whether the plugin has a page of its own to run it in; its picture stands there until that has drawn. */
  frame: boolean;
  /** What its frame kept when the learner last used this figure, and when they last used any figure of the plugin's. */
  kept?: { state: unknown; latest: unknown };
}

/** What stands under a figure whose plugin isn't drawing it. */
export function widgetNote({ state, name, svg }: Pick<WidgetView, "state" | "name" | "svg">): string {
  const picture = svg ? "Shown as a picture: the" : "This figure needs the";
  if (state === "off") return `${picture} ${name} plugin${svg ? " is" : ", which is"} turned off.`;
  if (state === "missing") return `${picture} ${name} plugin${svg ? " isn't" : ", which isn't"} installed.`;
  if (state === "failed") return svg ? `Shown as a picture: the ${name} plugin couldn't draw it just now.` : `The ${name} plugin couldn't draw this figure.`;
  return "";
}
