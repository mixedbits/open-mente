import type { WidgetView } from "@openmente/plugin-sdk";
import { ApiError, call } from "./http.ts";

/** How a plugin's figure is shown now; null when the text isn't one. */
export const getWidget = (block: string) => call<{ widget: WidgetView | null }>("/api/widget", { block }).then((r) => r.widget);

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

export interface PluginList {
  plugins: PluginView[];
  /** What was found where plugins are kept and isn't an official one, whole and unchanged: never run. */
  refused: { id: string; name: string; message: string }[];
}

const change = async (id: string, method: "PUT" | "DELETE", body: object): Promise<PluginList> => {
  const res = await fetch(`/api/plugins/${encodeURIComponent(id)}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as PluginList & { message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return data;
};

export const listPlugins = () => call<PluginList>("/api/plugins");
export const turnPlugin = (id: string, enabled: boolean) => change(id, "PUT", { enabled });
export const removePlugin = (id: string) => change(id, "DELETE", {});
