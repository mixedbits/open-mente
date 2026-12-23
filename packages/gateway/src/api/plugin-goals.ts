import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { PluginCatalogue } from "../plugins/catalogue.ts";
import { matches, pluginsForGoal, setGoalPlugin, type PluginHost } from "../plugins/host.ts";
import type { PluginShelf } from "../plugins/shelf.ts";
import type { UpdateChoices } from "../plugins/choices.ts";
import { StateError, type Store } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

export async function handleGoalPlugins(
  store: Store | undefined, host: PluginHost | undefined, shelf: PluginShelf | undefined, catalogue: PluginCatalogue | undefined, choices: UpdateChoices | undefined, req: IncomingMessage, res: ServerResponse, path: string,
): Promise<boolean> {
  const match = /^\/api\/goals\/([a-zA-Z0-9-]+)\/plugins(?:\/([a-z][a-z0-9-]{0,47}))?$/.exec(path);
  if (!match) return false;
  if (!store || !host) throw new HttpError(503, "plugins_unavailable", "Plugins aren't available.");
  const [, goal, id] = match;
  try {
    if (store.getGoal(goal!).learnerId !== store.currentLearner()?.id) throw new HttpError(404, "not_found", "That goal isn't here.");
    if (req.method === "GET" && !id) {
      // What there is to add that fits this goal, from the list as it was last fetched: nothing is asked of the web here.
      await shelf?.ready;
      const answered = (await choices?.read())?.notNow ?? [];
      const here = new Set(host.list().map((plugin) => plugin.id));
      const suggested = (catalogue?.offers() ?? []).filter((offer) => !here.has(offer.id) && !answered.includes(`plugin ${offer.id} ${goal}`) && matches(offer, store.getGoal(goal!).statement)).map(({ release: _release, ...offer }) => ({ ...offer, update: false, adding: shelf?.isAdding(offer.id) ?? false }));
      sendJson(res, 200, { plugins: pluginsForGoal(store, host, goal!), suggested });
      return true;
    }
    if (req.method === "PUT" && id) {
      if (!host.list().some((plugin) => plugin.id === id)) throw new HttpError(404, "not_found", "That plugin isn't installed.");
      const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(await readJsonBody(req, 512));
      setGoalPlugin(store, goal!, id, enabled);
      sendJson(res, 200, { plugins: pluginsForGoal(store, host, goal!) });
      return true;
    }
  } catch (error) {
    if (error instanceof StateError && error.code === "not_found") throw new HttpError(404, error.code, error.message);
    throw error;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
