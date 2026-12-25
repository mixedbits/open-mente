import { createHash } from "node:crypto";
import { pluginName, readWidget, type Data, type WidgetView } from "@openmente/plugin-sdk";
import type { Store } from "../state/store.ts";
import type { PluginHost } from "./host.ts";

/**
 * A plugin's figure in a text, and what stands in for it when the plugin is off, gone or fails (DESIGN §13i). The first
 * time a plugin draws a figure, its still picture and its words are kept here under the figure's own text. So wherever
 * that text is shown (a lesson, a reply, a problem), the picture is found, and nothing about the lesson has to change.
 */

const MOST_SVG = 60_000;
const MOST_WORDS = 2000;
/** Figures drawn at once: a text may have a dozen, and a tutor's tools need room for their own calls beside them. */
const DRAWN_AT_ONCE = 2;
/** How long a figure that couldn't be drawn isn't tried again: a slow or broken plugin would hold up every look at the page. */
const REST_AFTER_FAILURE = 5 * 60_000;

interface Kept {
  name: string;
  svg: string;
  words: string;
  /** Of the plugin that drew it: another version draws it again. */
  version: string;
}
type Still = Pick<Kept, "svg" | "words">;

function keyOf(block: string): string {
  return createHash("sha256").update(block.trim().replaceAll("\r\n", "\n")).digest("hex");
}

/** The picture kept of a figure, if a plugin has drawn it. */
export function keptWidget(store: Store, block: string): Kept | undefined {
  return store.db.get<Kept>("SELECT plugin_name AS name, svg, words, plugin_version AS version FROM plugin_stills WHERE id = ?", keyOf(block));
}

export function pluginIsOff(store: Store, id: string): boolean {
  return store.db.get("SELECT 1 FROM plugins_off WHERE plugin_id = ?", id) !== undefined;
}

/** Turns a plugin off or on for everything. What it drew, and each goal's own choice, stay as they are. */
export function setPluginOff(store: Store, id: string, off: boolean): void {
  if (off) store.db.run("INSERT INTO plugins_off (plugin_id) VALUES (?) ON CONFLICT(plugin_id) DO NOTHING", id);
  else store.db.run("DELETE FROM plugins_off WHERE plugin_id = ?", id);
}

/** The most a figure keeps of how it was left, in characters of JSON. */
export const MOST_LEFT = 40_000;

/** Keeps a figure as the learner left it, for the next time it is shown, with what the tutor may be told of it. */
export function keepFigure(store: Store, learnerId: string, block: string, { state, words }: { state: Data; words: string }): void {
  const { plugin, title } = readWidget(block)!;
  store.db.run(
    `INSERT INTO plugin_figures (learner_id, id, plugin_id, title, state, words, used_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(learner_id, id) DO UPDATE SET state = excluded.state, words = excluded.words, used_at = excluded.used_at`,
    learnerId, keyOf(block), plugin, title, JSON.stringify(state), words.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim().slice(0, MOST_WORDS), new Date().toISOString(),
  );
}

/** The most records of a plugin's a learner has; past it the oldest go. */
export const MOST_RECORDS = 1000;

/** Keeps a record of a plugin's, or changes it; with nothing for `data`, it is removed. */
export function keepRecord(store: Store, learnerId: string, plugin: string, id: string, data: Data): void {
  if (data === null) {
    store.db.run("DELETE FROM plugin_records WHERE learner_id = ? AND plugin_id = ? AND id = ?", learnerId, plugin, id);
    return;
  }
  store.db.run(
    "INSERT INTO plugin_records (learner_id, plugin_id, id, data, kept_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(learner_id, plugin_id, id) DO UPDATE SET data = excluded.data, kept_at = excluded.kept_at",
    learnerId, plugin, id, JSON.stringify(data), new Date().toISOString(),
  );
  store.db.run(
    "DELETE FROM plugin_records WHERE learner_id = ? AND plugin_id = ? AND id NOT IN (SELECT id FROM plugin_records WHERE learner_id = ? AND plugin_id = ? ORDER BY kept_at DESC, id DESC LIMIT ?)",
    learnerId, plugin, learnerId, plugin, MOST_RECORDS,
  );
}

/** A plugin's records of a learner, the last kept first. */
export function recordsOf(store: Store, learnerId: string, plugin: string): { id: string; at: string; data: unknown }[] {
  return store.db.all<{ id: string; kept_at: string; data: string }>("SELECT id, kept_at, data FROM plugin_records WHERE learner_id = ? AND plugin_id = ? ORDER BY kept_at DESC, id DESC", learnerId, plugin)
    .map(({ id, kept_at, data }) => ({ id, at: kept_at, data: JSON.parse(data) as unknown }));
}

/** How the learner left this figure, and the plugin's figure they used last; null for each there isn't. */
export function leftFigure(store: Store, learnerId: string, block: string): { state: unknown; latest: unknown } {
  const read = (row: { state: string } | undefined): unknown => (row ? JSON.parse(row.state) : null);
  return {
    state: read(store.db.get("SELECT state FROM plugin_figures WHERE learner_id = ? AND id = ?", learnerId, keyOf(block))),
    latest: read(store.db.get("SELECT state FROM plugin_figures WHERE learner_id = ? AND plugin_id = ? ORDER BY used_at DESC LIMIT 1", learnerId, readWidget(block)!.plugin)),
  };
}

/** The plugin's figure the learner used last, in words, when that was after `since`; or how they left the one `block` is. */
export function figureInUse(store: Store, learnerId: string, plugin: string, { since, block }: { since?: Date; block?: string | undefined }): { title: string; words: string } | undefined {
  return store.db.get(
    "SELECT title, words FROM plugin_figures WHERE learner_id = ? AND plugin_id = ? AND used_at > ? AND (? IS NULL OR id = ?) AND words <> '' ORDER BY used_at DESC LIMIT 1",
    learnerId, plugin, since?.toISOString() ?? "", block === undefined ? null : keyOf(block), block === undefined ? null : keyOf(block),
  );
}

/** A picture and its words, if that is what a plugin answered with. The page shows the picture as an image, where no script in it runs. */
export function stillIn(answer: unknown): Still | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { svg, words } = answer as Record<string, unknown>;
  if (typeof svg !== "string" || svg.length > MOST_SVG || /\p{Cs}/u.test(svg)) return null;
  // An image without its namespace, or cut short, is a broken one.
  if (!/^<svg\s[^>]*xmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(svg) || !/(?:<\/svg>|^<svg\s[^>]*\/>)\s*$/.test(svg)) return null;
  if (typeof words !== "string" || words.trim() === "") return null;
  return { svg, words: words.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " ").trim().slice(0, MOST_WORDS) };
}

/** The drawing under way for one host: a figure asked for twice is drawn once, and only a few at a time. */
class Drawing {
  readonly under = new Map<string, Promise<Still | null>>();
  readonly failed = new Map<string, number>();
  #running = 0;
  readonly #waiting: (() => void)[] = [];

  async once(key: string, draw: () => Promise<Still | null>): Promise<Still | null> {
    const known = this.under.get(key);
    if (known) return known;
    if ((this.failed.get(key) ?? 0) > Date.now() - REST_AFTER_FAILURE) return null;
    const made = this.#inTurn(draw).then((still) => {
      if (this.failed.size > 500) this.failed.clear();
      if (still) this.failed.delete(key);
      else this.failed.set(key, Date.now());
      return still;
    }).finally(() => this.under.delete(key));
    this.under.set(key, made);
    return made;
  }

  async #inTurn(draw: () => Promise<Still | null>): Promise<Still | null> {
    if (this.#running >= DRAWN_AT_ONCE) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    else this.#running++;
    try {
      return await draw();
    } catch {
      return null;
    } finally {
      // The turn is passed on, or given back.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running--;
    }
  }
}
const drawings = new WeakMap<PluginHost, Drawing>();

async function drawn(host: PluginHost, plugin: string, kind: string, block: string): Promise<Still | null> {
  const description = await host.call(plugin, { method: "read", kind, text: block });
  return description === null ? null : stillIn(await host.call(plugin, { method: "still", kind, description }));
}

/** How a figure is shown now, or nothing when the text isn't one of a plugin's. It never throws for what a plugin does. */
export async function widgetView(store: Store, host: PluginHost, block: string): Promise<WidgetView | null> {
  const widget = readWidget(block);
  if (widget === null) return null;
  const { plugin, kind, title } = widget;
  const here = host.list().find(({ id }) => id === plugin);
  const kept = keptWidget(store, block);
  const view = (state: WidgetView["state"], still: Pick<Kept, "name" | "svg" | "words"> | undefined = kept): WidgetView => ({
    state, plugin, title, name: here?.title ?? still?.name ?? pluginName(plugin), svg: still?.svg ?? null, words: still?.words ?? "", frame: state === "on" && host.hasFrame(plugin),
  });
  if (here === undefined) return view("missing");
  if (pluginIsOff(store, plugin)) return view("off");
  const version = host.versionOf(plugin);
  if (kept?.version === version && kept.name === here.title) return view("on");
  let drawing = drawings.get(host);
  if (!drawing) drawings.set(host, (drawing = new Drawing()));
  const key = keyOf(block);
  const still = await drawing.once(`${plugin} ${version} ${key}`, () => drawn(host, plugin, kind, block));
  // The picture an earlier version drew is a better one than none.
  if (still === null) return view("failed");
  store.db.run(
    `INSERT INTO plugin_stills (id, plugin_id, plugin_name, plugin_version, svg, words, made_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET plugin_id = excluded.plugin_id, plugin_name = excluded.plugin_name, plugin_version = excluded.plugin_version, svg = excluded.svg, words = excluded.words, made_at = excluded.made_at`,
    key, plugin, here.title, version, still.svg, still.words, new Date().toISOString(),
  );
  return view("on", { name: here.title, ...still });
}
