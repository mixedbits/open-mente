import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { WIDGET_CHARS } from "@openmente/plugin-sdk";
import type { PluginManifest } from "@openmente/plugin-sdk";
import type { PluginHost } from "../plugins/host.ts";
import type { PluginShelf } from "../plugins/shelf.ts";
import { pluginIsOff, setPluginOff, widgetView } from "../plugins/widgets.ts";
import type { Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/** A plugin's id, or a refused folder's name, from the address. It is only ever looked for among those there are. */
function nameIn(written: string | undefined): string | undefined {
  try {
    return written === undefined ? undefined : decodeURIComponent(written);
  } catch {
    return undefined;
  }
}

/** What a plugin takes part in, for the learner to know what they have turned on. */
function partsOf({ guidance, facts, checks, tools, kinds }: PluginManifest): string[] {
  return [
    ...(kinds?.length ? ["interactive figures"] : []),
    ...(guidance ? ["how a subject is taught"] : []),
    ...(facts || tools?.length ? ["what its own code works out, for the models"] : []),
    ...(checks ? ["checks on what the models write"] : []),
  ];
}

/** The plugins that are here, each on or off for everything, and how a figure of one is shown. */
export async function handlePlugins(store: Store | undefined, host: PluginHost | undefined, shelf: PluginShelf | undefined, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const id = nameIn(/^\/api\/plugins\/([^/]{1,600})$/.exec(path)?.[1]);
  if (path !== "/api/plugins" && path !== "/api/widget" && !id) return false;
  if (!store || !host) throw new HttpError(503, "plugins_unavailable", "Plugins aren't available.");
  await shelf?.ready;
  const list = () => ({
    plugins: host.list().map((plugin) => ({
      id: plugin.id,
      title: plugin.title,
      about: plugin.about ?? null,
      subjects: plugin.subjects,
      parts: partsOf(plugin),
      version: shelf?.isBeingWritten(plugin.id) ? null : host.versionOf(plugin.id) || null,
      enabled: !pluginIsOff(store, plugin.id),
      failing: host.resting(plugin.id),
    })),
    refused: (shelf?.refused() ?? []).map(({ id: folder, name, message }) => ({ id: folder, name, message })),
  });
  if (path === "/api/plugins" && req.method === "GET") {
    sendJson(res, 200, list());
    return true;
  }
  if (path === "/api/widget" && req.method === "POST") {
    const { block } = z.strictObject({ block: z.string().max(WIDGET_CHARS) }).parse(await readJsonBody(req, 4 * WIDGET_CHARS + 100));
    sendJson(res, 200, { widget: await widgetView(store, host, block) });
    return true;
  }
  if (id && req.method === "PUT") {
    if (!host.list().some((plugin) => plugin.id === id)) throw new HttpError(404, "not_found", "That plugin isn't installed.");
    const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(await readJsonBody(req, 512));
    setPluginOff(store, id, !enabled);
    sendJson(res, 200, list());
    return true;
  }
  if (id && req.method === "DELETE") {
    if (!(await shelf?.remove(id))) throw new HttpError(404, "not_found", "That plugin isn't installed.");
    // Added again one day, it is on.
    setPluginOff(store, id, false);
    sendJson(res, 200, list());
    return true;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
