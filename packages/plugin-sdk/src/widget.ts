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
const KIND = /^\s*kind\s*:\s*([a-z][a-z0-9-]{0,47})\.([a-z][a-z0-9-]{0,47})\s*$/;

/** The widget a block asks for, or nothing when it names none. */
export function readWidget(block: string): Widget | null {
  if (block.length > WIDGET_CHARS) return null;
  const rows = block.trim().split(/\r?\n/);
  const named = KIND.exec(rows[0] ?? "");
  if (!named) return null;
  const title = rows.slice(1).map((row) => /^\s*title\s*:\s*(.+?)\s*$/.exec(row)?.[1]).find((found) => found !== undefined) ?? "";
  return { plugin: named[1]!, kind: named[2]!, title: title.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 120) };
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
}

/** What stands under a figure whose plugin isn't drawing it. */
export function widgetNote({ state, name, svg }: Pick<WidgetView, "state" | "name" | "svg">): string {
  const picture = svg ? "Shown as a picture: the" : "This figure needs the";
  if (state === "off") return `${picture} ${name} plugin${svg ? " is" : ", which is"} turned off.`;
  if (state === "missing") return `${picture} ${name} plugin${svg ? " isn't" : ", which isn't"} installed.`;
  if (state === "failed") return svg ? `Shown as a picture: the ${name} plugin couldn't draw it just now.` : `The ${name} plugin couldn't draw this figure.`;
  return "";
}
