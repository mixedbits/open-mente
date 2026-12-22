import { createHash } from "node:crypto";
import { pluginName, readWidget, type WidgetView } from "@openmente/plugin-sdk";
import type { Store } from "../state/store.ts";
import type { PluginHost } from "./host.ts";

/**
 * A plugin's figure in a text, and what stands in for it when the plugin is off, gone or fails (DESIGN §13i). The first
 * time a plugin draws a figure, its still picture and its words are kept here under the figure's own text. So wherever
 * that text is shown (a lesson, a reply, a problem), the picture is found, and nothing about the lesson has to change.
 */

const MOST_SVG = 60_000;
const MOST_WORDS = 2000;

interface Kept {
  name: string;
  svg: string;
  words: string;
}

function keyOf(block: string): string {
  return createHash("sha256").update(block.trim().replaceAll("\r\n", "\n")).digest("hex");
}

/** The picture kept of a figure, if a plugin has drawn it. */
export function keptWidget(store: Store, block: string): Kept | undefined {
  return store.db.get<Kept>("SELECT plugin_name AS name, svg, words FROM plugin_stills WHERE id = ?", keyOf(block));
}

export function pluginIsOff(store: Store, id: string): boolean {
  return store.db.get("SELECT 1 FROM plugins_off WHERE plugin_id = ?", id) !== undefined;
}

/** Turns a plugin off or on for everything. What it drew, and each goal's own choice, stay as they are. */
export function setPluginOff(store: Store, id: string, off: boolean): void {
  if (off) store.db.run("INSERT INTO plugins_off (plugin_id) VALUES (?) ON CONFLICT(plugin_id) DO NOTHING", id);
  else store.db.run("DELETE FROM plugins_off WHERE plugin_id = ?", id);
}

/** A picture and its words, if that is what a plugin answered with. The page shows the picture as an image, where no script in it runs. */
function stillIn(answer: unknown): Pick<Kept, "svg" | "words"> | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { svg, words } = answer as Record<string, unknown>;
  if (typeof svg !== "string" || !svg.startsWith("<svg ") || svg.length > MOST_SVG) return null;
  if (typeof words !== "string" || words.trim() === "") return null;
  return { svg, words: words.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, MOST_WORDS) };
}

/** How a figure is shown now, or nothing when the text isn't one of a plugin's. It never throws for what a plugin does. */
export async function widgetView(store: Store, host: PluginHost, block: string, signal?: AbortSignal): Promise<WidgetView | null> {
  const widget = readWidget(block);
  if (widget === null) return null;
  const { plugin, kind, title } = widget;
  const manifest = host.list().find(({ id }) => id === plugin);
  const kept = keptWidget(store, block);
  const view = (state: WidgetView["state"], still: Kept | undefined = kept): WidgetView => ({
    state, plugin, title, name: manifest?.title ?? still?.name ?? pluginName(plugin), svg: still?.svg ?? null, words: still?.words ?? "",
  });
  if (manifest === undefined) return view("missing");
  if (pluginIsOff(store, plugin)) return view("off");
  if (kept !== undefined) return view("on");
  try {
    const description = await host.call(plugin, { method: "read", kind, text: block }, signal);
    const still = description === null ? null : stillIn(await host.call(plugin, { method: "still", kind, description }, signal));
    if (still === null) return view("failed");
    store.db.run(
      "INSERT INTO plugin_stills (id, plugin_id, plugin_name, svg, words, made_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      keyOf(block), plugin, manifest.title, still.svg, still.words, new Date().toISOString(),
    );
    return view("on", { name: manifest.title, ...still });
  } catch {
    signal?.throwIfAborted();
    return view("failed");
  }
}

