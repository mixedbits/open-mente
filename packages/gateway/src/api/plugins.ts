import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { WIDGET_CHARS } from "@openmente/plugin-sdk";
import type { PluginHost } from "../plugins/host.ts";
import { pluginIsOff, setPluginOff, widgetView } from "../plugins/widgets.ts";
import type { Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/** The plugins that are here, each on or off for everything, and how a figure of one is shown. */
export async function handlePlugins(store: Store | undefined, host: PluginHost | undefined, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const id = /^\/api\/plugins\/([a-z][a-z0-9-]{0,47})$/.exec(path)?.[1];
  if (path !== "/api/plugins" && path !== "/api/widget" && !id) return false;
  if (!store || !host) throw new HttpError(503, "plugins_unavailable", "Plugins aren't available.");
  const list = () => ({ plugins: host.list().map((plugin) => ({ id: plugin.id, title: plugin.title, enabled: !pluginIsOff(store, plugin.id) })) });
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
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
