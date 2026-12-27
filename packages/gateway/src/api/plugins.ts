import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { readWidget, WIDGET_CHARS, type Data } from "@openmente/plugin-sdk";
import type { PluginManifest } from "@openmente/plugin-sdk";
import { CatalogueError, byVersion, type PluginCatalogue } from "../plugins/catalogue.ts";
import { validData, type PluginHost } from "../plugins/host.ts";
import type { PluginShelf } from "../plugins/shelf.ts";
import { mayAnswerLearner } from "../plugins/taking-part.ts";
import { keepFigure, keepRecord, leftFigure, MOST_LEFT, pluginIsOff, recordsOf, setPluginOff, widgetView } from "../plugins/widgets.ts";
import type { Store } from "../state/store.ts";
import { VerifierError, type Verifier } from "../verify/verifier.ts";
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
function partsOf({ guidance, facts, checks, tools, kinds, exercises }: PluginManifest): string[] {
  return [
    ...(kinds?.length ? ["interactive figures"] : []),
    ...(guidance ? ["how a subject is taught"] : []),
    ...(facts || tools?.length ? ["what its own code works out, for the models"] : []),
    ...(exercises ? ["practice and check questions, which it sets and grades itself"] : []),
    ...(checks ? ["checks on what the models write"] : []),
  ];
}

/** The longest Python a figure may have run, and the longest it may leave, in characters; and how long it may take. */
const MOST_PYTHON = 30_000;
const MOST_RESULT = 60_000;
const PYTHON_TIME = 3000;
/** One figure's at a time. */
let isRunningPython = false;

/** Runs a figure's Python in the checker's sandbox, where it reaches nothing (D198). What goes wrong is told in words for the learner. */
async function runPython(verifier: Pick<Verifier, "call"> | undefined, code: Data): Promise<Data> {
  if (typeof code !== "string" || code.length > MOST_PYTHON) throw new HttpError(400, "invalid", "That is too much Python for a figure to run.");
  if (!verifier) throw new HttpError(503, "python_unavailable", "Python can't be run just now.");
  if (isRunningPython) throw new HttpError(409, "python_busy", "Other code is still running. Try again in a moment.");
  isRunningPython = true;
  try {
    const result = await verifier.call<Data>("om_python", [code], PYTHON_TIME);
    // The code can get round what the sandbox checks of it.
    if (JSON.stringify(result).length > MOST_RESULT) throw new HttpError(422, "python_failed", "The code left a result that is too long.");
    return result;
  } catch (error) {
    if (!(error instanceof VerifierError)) throw error;
    if (error.kind === "timeout") throw new HttpError(422, "python_stopped", `The code was stopped: it ran for more than ${PYTHON_TIME / 1000} seconds.`);
    if (error.kind === "crashed") throw new HttpError(422, "python_stopped", "The code was stopped: it used too much memory, went too deep, or left something that can't be read.");
    if (error.kind === "unavailable") throw new HttpError(503, "python_unavailable", "Python can't be run just now.");
    throw new HttpError(422, "python_failed", error.message.slice(0, 500));
  } finally {
    isRunningPython = false;
  }
}

/** The plugins that are here, each on or off for everything, and how a figure of one is shown. */
export async function handlePlugins(store: Store | undefined, host: PluginHost | undefined, shelf: PluginShelf | undefined, catalogue: PluginCatalogue | undefined, verifier: Pick<Verifier, "call"> | undefined, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const id = nameIn(/^\/api\/plugins\/([^/]{1,600})$/.exec(path)?.[1]);
  const added = nameIn(/^\/api\/plugins\/([^/]{1,600})\/add$/.exec(path)?.[1]);
  if (!["/api/plugins", "/api/plugin-offers", "/api/widget", "/api/widget/ask", "/api/widget/python", "/api/widget/keep", "/api/widget/record", "/api/widget/records"].includes(path) && !id && !added) return false;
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
    // Not here yet, or here in an older version. One being written is its writer's to change.
    offers: (catalogue?.offers() ?? []).filter((offer) => !shelf?.isBeingWritten(offer.id) && (!host.versionOf(offer.id) || byVersion(offer.version, host.versionOf(offer.id)) < 0))
      .map(({ release: _release, ...offer }) => ({ ...offer, update: host.versionOf(offer.id) !== "" })),
    adding: shelf?.adding() ?? {},
  });
  /** What the learner is told when the list or a plugin can't be had. */
  const inWords = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } catch (error) {
      if (error instanceof CatalogueError) throw new HttpError(502, "plugin_unavailable", error.message);
      throw error;
    }
  };
  if (path === "/api/plugins" && req.method === "GET") {
    sendJson(res, 200, list());
    return true;
  }
  if (path === "/api/plugin-offers" && req.method === "POST") {
    if (shelf) await inWords(shelf.refresh());
    const note = catalogue?.outOfDate ? "The list of plugins is too old to go by, so none can be added now. If this computer's date is right, try again in a few days." : null;
    sendJson(res, 200, { ...list(), note });
    return true;
  }
  if (added && req.method === "POST") {
    const offer = catalogue?.offers().find((each) => each.id === added);
    if (!offer || !shelf) throw new HttpError(404, "not_found", "That plugin isn't in the list any more. Open this page again.");
    // A new one is off until the learner turns it on (D190), and before it is here, so that it never runs unasked. A newer
    // version, also of one that ran before it was refused, is as they had it.
    if (!host.versionOf(added) && !shelf.refused().some((plugin) => plugin.id === added && plugin.reason !== "unofficial")) setPluginOff(store, added, true);
    await inWords(shelf.add(offer));
    sendJson(res, 200, list());
    return true;
  }
  if (path === "/api/widget" && req.method === "POST") {
    const { block } = z.strictObject({ block: z.string().max(WIDGET_CHARS) }).parse(await readJsonBody(req, 4 * WIDGET_CHARS + 100));
    const widget = await widgetView(store, host, block);
    const learner = store.currentLearner();
    sendJson(res, 200, { widget: widget?.frame && learner ? { ...widget, kept: leftFigure(store, learner.id, block) } : widget });
    return true;
  }
  if (path.startsWith("/api/widget/") && req.method === "POST") {
    const { block, data, words, id: record, extended } = z.strictObject({ extended: z.literal(true).optional(), id: z.string().regex(/^[\w-]{1,40}$/).optional(), block: z.string().max(WIDGET_CHARS), data: z.custom<Data>((value) => (path === "/api/widget/python" && typeof value === "string") || value !== undefined && validData(value) && JSON.stringify(value).length <= MOST_LEFT), words: z.string().max(4000).default("") })
      .parse(await readJsonBody(req, 4 * (WIDGET_CHARS + MOST_LEFT + 4000) + 100));
    const widget = readWidget(block);
    const manifest = widget && host.list().find((plugin) => plugin.id === widget.plugin);
    const learner = store.currentLearner();
    if (!learner || !manifest?.kinds?.some((kind) => kind.name === widget?.kind && kind.asks) || pluginIsOff(store, manifest.id)) throw new HttpError(404, "not_found", "The plugin this figure needs isn't on.");
    if (path === "/api/widget/records") {
      sendJson(res, 200, { records: recordsOf(store, learner.id, manifest.id) });
      return true;
    }
    if (path === "/api/widget/record") {
      if (record === undefined) throw new HttpError(400, "invalid", "A record needs an id.");
      keepRecord(store, learner.id, manifest.id, record, data);
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (path === "/api/widget/keep") {
      keepFigure(store, learner.id, block, { state: data, words });
      sendJson(res, 200, { ok: true });
      return true;
    }
    // One opened by itself (a game from its start) is about no question: a lesson left at its check would else close it for weeks.
    const { start } = manifest;
    if (block !== start?.block && !mayAnswerLearner(store, learner.id, manifest, block)) {
      throw new HttpError(409, "graded_open", `This could answer a question you still have open (this lesson's check, homework or an exam), so it waits until you have answered.${start ? ` ${start.label}, on your goal's page, works meanwhile.` : ""}`);
    }
    if (path === "/api/widget/python") {
      sendJson(res, 200, { answer: await runPython(verifier, data) });
      return true;
    }
    if (extended && block !== start?.block) throw new HttpError(403, "not_standalone", "Open the plugin from its goal for longer analysis.");
    const answer = await host.call(manifest.id, { method: "ask", kind: widget!.kind, data, ...(extended ? { extended } : {}) }, undefined, true).catch(() => {
      throw new HttpError(502, "plugin_failed", host.resting(manifest.id) ? `The ${manifest.title} plugin failed several times in a row, so it is left alone for five minutes. Try again after that.` : `The ${manifest.title} plugin didn't answer. Try again.`);
    });
    sendJson(res, 200, { answer });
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
    // Added again one day, or still there since its files couldn't be deleted, it is off.
    setPluginOff(store, id, true);
    sendJson(res, 200, list());
    return true;
  }
  throw new HttpError(405, "method_not_allowed", "Method not allowed.");
}
