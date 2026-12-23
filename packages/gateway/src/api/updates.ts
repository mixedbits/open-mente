import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, updateConfig } from "../config.ts";
import type { PluginCatalogue } from "../plugins/catalogue.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/** Where a version's notes and installer are. */
const RELEASE_PAGE = "https://github.com/mixedbits/open-mente/releases/tag/v";

/** Whether the app looks for new versions once a day, and the newer one there is, from the list as it was last fetched. */
export async function handleUpdates(home: string | undefined, catalogue: PluginCatalogue | undefined, current: string, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/updates") return false;
  if (req.method !== "GET" && req.method !== "PUT") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
  let { check } = (await loadConfig(home)).updates;
  if (req.method === "PUT") {
    const wanted = z.strictObject({ check: z.boolean() }).parse(await readJsonBody(req, 200));
    check = (await updateConfig((now) => ({ ...now, updates: wanted }), home)).updates.check;
  }
  await catalogue?.read();
  const newer = catalogue?.newerApp(current);
  sendJson(res, 200, { check, current, newer: newer ? { ...newer, page: RELEASE_PAGE + newer.version } : null });
  return true;
}
