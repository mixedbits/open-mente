import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome, saveConfig, type Config } from "../config.ts";
import { isEditableKind, type EditableKind } from "../prompts/kind-names.ts";
import { CHECKS_NOTE, promptKind, promptKinds, WORKSHEETS_NOTE, type PromptKindInfo } from "../prompts/kinds.ts";
import { TEMPLATE_PIECES_MAX, TEMPLATE_TEXT_MAX, TemplatePieceSchema, templateHash, templateTextLength, type TemplatePiece } from "../prompts/template.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";

/**
 * Settings → Prompts (PX5, D137): the app's instructions for each kind of thing it makes, and the ones changed here,
 * used for every later fresh build of that kind, for every learner, until the app's are put back. Checks are read only.
 */

export interface PromptSettingsDeps {
  home?: string;
  now?: () => Date;
}

/** The most a request saving a kind's instructions may be. */
const BODY_MAX = 512 * 1024;

const SaveSchema = z.strictObject({ pieces: z.array(TemplatePieceSchema).min(1).max(TEMPLATE_PIECES_MAX) });

type Override = Config["prompts"][string];

/** A kind as Settings shows it: the app's instructions, and the changed ones, if any, with whether the app's changed since. */
function kindView(kind: PromptKindInfo, override: Override | undefined) {
  if (!override) return { ...kind, yours: null };
  // The app's instructions are no longer those it had when these were changed: an update changed them.
  const updated = templateHash(kind.app) !== override.baseHash;
  return { ...kind, yours: { pieces: override.pieces, changedAt: override.changedAt, updated, base: override.base } };
}

function editableKind(id: string): { kind: PromptKindInfo; id: EditableKind } {
  const kind = promptKind(id);
  if (!kind) throw new HttpError(404, "not_found", "The app has no prompt of that kind.");
  if (kind.readOnly || !isEditableKind(id)) throw new HttpError(400, "not_editable", CHECKS_NOTE);
  return { kind, id };
}

/** Changed instructions, checked: within bounds, not empty, and only the slots the kind has, each once. */
function checkedPieces(kind: PromptKindInfo, pieces: TemplatePiece[]): TemplatePiece[] {
  if (templateTextLength(pieces) > TEMPLATE_TEXT_MAX) throw new HttpError(413, "too_long", "The instructions are too long.");
  const known = new Set(kind.slots.map((s) => s.name));
  const used = new Set<string>();
  let text = "";
  for (const piece of pieces) {
    if ("text" in piece) {
      text += piece.text;
      continue;
    }
    if (!known.has(piece.slot)) throw new HttpError(400, "unknown_slot", `The ${kind.name.toLowerCase()} prompt has no part called "${piece.slot}".`);
    if (used.has(piece.slot)) throw new HttpError(400, "repeated_slot", `"${piece.slot}" is in the instructions more than once.`);
    used.add(piece.slot);
  }
  if (!text.trim()) throw new HttpError(400, "empty", "The instructions can't be empty.");
  return pieces;
}

async function overridesIn(home: string): Promise<{ config: Config; prompts: Config["prompts"] }> {
  const config = await loadConfig(home);
  return { config, prompts: { ...config.prompts } };
}

/** GET /api/prompt-settings — every kind, the app's instructions and the changed ones. */
async function sendKinds(home: string, res: ServerResponse): Promise<void> {
  const { prompts } = await overridesIn(home);
  const kinds = promptKinds().map((k) => kindView(k, prompts[k.id]));
  sendJson(res, 200, { kinds, worksheets: WORKSHEETS_NOTE, checks: CHECKS_NOTE });
}

/**
 * PUT /api/prompt-settings/{kind} { pieces } — **Save as yours**: used for every later fresh build of the kind, with
 * the app's instructions now kept beside them, to tell when an update changes those. The app's own, unchanged, is
 * the app's: nothing is kept.
 */
async function saveKind(deps: PromptSettingsDeps, home: string, id: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { kind, id: kindId } = editableKind(id);
  const body = SaveSchema.parse(await readJsonBody(req, BODY_MAX));
  const pieces = checkedPieces(kind, body.pieces);
  const { config, prompts } = await overridesIn(home);
  const baseHash = templateHash(kind.app);
  if (templateHash(pieces) === baseHash) delete prompts[kindId];
  else prompts[kindId] = { pieces, changedAt: (deps.now?.() ?? new Date()).toISOString(), baseHash, base: kind.app };
  await saveConfig({ ...config, prompts }, home);
  sendJson(res, 200, kindView(kind, prompts[kindId]));
}

/** DELETE /api/prompt-settings/{kind} — **Put the app's back**. */
async function putBack(home: string, id: string, res: ServerResponse): Promise<void> {
  const { kind, id: kindId } = editableKind(id);
  const { config, prompts } = await overridesIn(home);
  delete prompts[kindId];
  await saveConfig({ ...config, prompts }, home);
  sendJson(res, 200, kindView(kind, undefined));
}

export async function handlePromptSettings(deps: PromptSettingsDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  if (path !== "/api/prompt-settings" && !path.startsWith("/api/prompt-settings/")) return false;
  const home = deps.home ?? openmenteHome();
  if (path === "/api/prompt-settings" && req.method === "GET") {
    await sendKinds(home, res);
    return true;
  }
  const one = /^\/api\/prompt-settings\/([a-z_]{1,40})$/.exec(path);
  if (one && req.method === "PUT") {
    await saveKind(deps, home, one[1]!, req, res);
    return true;
  }
  if (one && req.method === "DELETE") {
    await putBack(home, one[1]!, res);
    return true;
  }
  throw new HttpError(404, "not_found", "Not found.");
}
