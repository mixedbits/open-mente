import type { PluginManifest, WidgetView } from "@openmente/plugin-sdk";
import { ApiError, call, send } from "./http.ts";

/** How a plugin's figure is shown now; null when the text isn't one. */
export const getWidget = (block: string) => call<{ widget: WidgetView | null }>("/api/widget", { block }).then((r) => r.widget);

/** Runs Python for a figure, in the checker's sandbox. */
export const runWidgetPython = (block: string, code: string) => call<{ answer: unknown }>("/api/widget/python", { block, data: code }).then((r) => r.answer);
/** What a figure asks its plugin; the answer is in the plugin's own form. */
export const askWidget = (block: string, data: unknown, extended?: true) => call<{ answer: unknown }>("/api/widget/ask", { block, data, extended }).then((r) => r.answer);
/** What a plugin's figures keep for good: all of it, and one record kept, or removed with null. */
export const widgetRecords = (block: string) => call<{ records: unknown[] }>("/api/widget/records", { block, data: null }).then((r) => r.records);
export const recordWidget = (block: string, id: string, data: unknown) => call<{ ok: true }>("/api/widget/record", { block, id, data });
/** Keeps a figure as the learner left it, and what the tutor may be told of it. */
export const keepWidget = (block: string, data: unknown, words: string) => call<{ ok: true }>("/api/widget/keep", { block, data, words });

/** A plugin on this computer, as Settings lists it. */
export interface PluginView {
  id: string;
  title: string;
  about: string | null;
  subjects: string[];
  /** What it takes part in, in a few words each. */
  parts: string[];
  /** Null for one being written, run from its writer's folder. */
  version: string | null;
  enabled: boolean;
  /** It failed several times in a row, and is left alone for a few minutes. */
  failing: boolean;
}

/** A plugin there is to add, or a newer version of one that is here. */
export interface PluginOffer {
  id: string;
  title: string;
  about: string;
  subjects: string[];
  version: string;
  /** What is downloaded, in bytes. */
  size: number;
  update: boolean;
}

export interface PluginList {
  plugins: PluginView[];
  /** What was found where plugins are kept and isn't an official one, whole and unchanged: never run. */
  refused: { id: string; name: string; message: string }[];
  /** From the published list, as it was last fetched. */
  offers: PluginOffer[];
  /** The ones being added now, each with how many bytes of it have come. */
  adding: Record<string, number>;
  /** Why nothing can be added now, said when the list was fetched. */
  note?: string | null;
}

const change = async (id: string, method: "PUT" | "DELETE", body: object): Promise<PluginList> => {
  const res = await fetch(`/api/plugins/${encodeURIComponent(id)}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as PluginList & { message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return data;
};

export const listPlugins = () => call<PluginList>("/api/plugins");
/** Fetches the published list, and answers with everything as it is then. */
export const findPlugins = () => call<PluginList>("/api/plugin-offers", {});
/** Told on the window when a plugin was put in, wherever that was. */
export const PLUGIN_ADDED = "openmente-plugin-added";
const beingAdded = new Map<string, Promise<PluginList>>();
/** Answers when the plugin is in. Asked again meanwhile, it waits on the same request: a browser has only a few at a time for the whole app. */
export const addPlugin = (id: string): Promise<PluginList> => {
  const under = beingAdded.get(id);
  if (under) return under;
  const adding = call<PluginList>(`/api/plugins/${encodeURIComponent(id)}/add`, {}).then((list) => {
    window.dispatchEvent(new Event(PLUGIN_ADDED));
    return list;
  }).finally(() => beingAdded.delete(id));
  beingAdded.set(id, adding);
  return adding;
};
/** The plugins there are to add that fit a goal, from the list as it was last fetched. */
export const suggestedPlugins = (slugOrId: string) => call<{ suggested: (PluginOffer & { adding: boolean })[] }>(`/api/goals/${encodeURIComponent(slugOrId)}/plugins`).then((r) => r.suggested);

/** A plugin's figure to open from a goal's page: its button's label, and its block. */
export interface PluginStart {
  plugin: string;
  label: string;
  block: string;
}

/** The figures to open from a goal's page, of the plugins that are on for it. */
export const pluginStarts = (slugOrId: string) =>
  call<{ plugins: { manifest: PluginManifest; enabled: boolean }[] }>(`/api/goals/${encodeURIComponent(slugOrId)}/plugins`)
    .then((r) => r.plugins.flatMap(({ manifest, enabled }) => (enabled && manifest.start ? [{ plugin: manifest.id, ...manifest.start }] : [])));

export interface PluginUpdate {
  id: string;
  title: string;
  version: string;
  size: number;
  has: string;
}

/** Whether the app looks for new versions once a day, and the newer one there is. */
export interface Updates {
  check: boolean;
  current: string;
  newer: { version: string; about: string; page: string } | null;
  /** Newer versions of the plugins that are here, `has` being the one that is. */
  plugins?: PluginUpdate[];
}
/** The version of the app that is running. */
export const appVersion = () => call<{ version: string }>("/api/health").then(({ version }) => version);
export const getUpdates = () => call<Updates>("/api/updates");
/** Offered, and not wanted: `version 0.2.0`, `plugin chess <goal>` or `update chess 0.3.0`. It isn't offered again. */
export const sayNotNow = (offer: string) => call<{ ok: true }>("/api/updates/not-now", { offer });
export const saveUpdates = (check: boolean) => send<Updates>("PUT", "/api/updates", { check });
export const turnPlugin = (id: string, enabled: boolean) => change(id, "PUT", { enabled });
export const removePlugin = (id: string) => change(id, "DELETE", {});
