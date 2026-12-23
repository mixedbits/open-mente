import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { PluginCatalogue } from "../plugins/catalogue.ts";
import { byVersion } from "../plugins/catalogue.ts";
import type { UpdateChoices } from "../plugins/choices.ts";
import type { PluginHost } from "../plugins/host.ts";
import type { PluginShelf } from "../plugins/shelf.ts";
import { pluginIsOff } from "../plugins/widgets.ts";
import type { Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/** Where a version's notes and installer are. */
const RELEASE_PAGE = "https://github.com/mixedbits/open-mente/releases/tag/v";

/**
 * Whether the app looks for new versions once a day, and the newer one there is, from the list as it was last fetched, until
 * it is dismissed; the same for the plugins that are here, none of which is ever updated without being asked. `not-now`: what
 * was offered and isn't wanted, a version of the app, a plugin for a goal, or a version of a plugin.
 */
export async function handleUpdates(choices: UpdateChoices | undefined, catalogue: PluginCatalogue | undefined, plugins: { store?: Store | undefined; host?: PluginHost | undefined; shelf?: PluginShelf | undefined }, current: string, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/updates" && path !== "/api/updates/not-now") return false;
  if (!choices) throw new HttpError(503, "updates_unavailable", "New versions can't be looked for here.");
  if (path === "/api/updates/not-now") {
    if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    const { offer } = z.strictObject({ offer: z.string().regex(/^(?:version [\d.]{5,20}|plugin [a-z0-9-]{1,48} [\w-]{1,80}|update [a-z0-9-]{1,48} [\d.]{5,20})$/) }).parse(await readJsonBody(req, 400));
    await choices.sayNotNow(offer);
    sendJson(res, 200, { ok: true });
    return true;
  }
  if (req.method === "PUT") await choices.change(z.strictObject({ check: z.boolean() }).parse(await readJsonBody(req, 200)));
  else if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  const { check, notNow } = await choices.read();
  await catalogue?.read();
  const newer = catalogue?.newerApp(current);
  await plugins.shelf?.ready;
  const updates = (catalogue?.offers() ?? []).flatMap(({ id, title, version, size }) => {
    const has = plugins.host?.versionOf(id);
    return has && !(plugins.store && pluginIsOff(plugins.store, id)) && !plugins.shelf?.isBeingWritten(id) && byVersion(version, has) < 0 && !notNow.includes(`update ${id} ${version}`) ? [{ id, title, version, size, has }] : [];
  });
  sendJson(res, 200, { check, current, plugins: updates, newer: newer && !notNow.includes(`version ${newer.version}`) ? { ...newer, page: RELEASE_PAGE + newer.version } : null });
  return true;
}
