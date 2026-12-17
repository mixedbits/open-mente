import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * A kind's instructions as a template (PX5, D137): fixed text, and named slots where the app puts the parts it adds for
 * each build (a lesson's rules for its subject, its figures). `form`: the part that tells the model the form to answer
 * in, which the app reads; it is shown marked, and changing it may leave the app unable to read the answer.
 */
export type TemplatePiece = { text: string; form?: true } | { slot: string; form?: true };

/** What the app puts in each slot for one build. A slot it has nothing for is left empty. */
export type SlotValues = Readonly<Record<string, string>>;

/** The most text a changed template may have. */
export const TEMPLATE_TEXT_MAX = 100_000;
/** The most pieces a changed template may have. */
export const TEMPLATE_PIECES_MAX = 200;

const SLOT_NAME = /^[a-z][a-z ]{0,39}$/;

export const TemplatePieceSchema = z.union([
  z.strictObject({ text: z.string().max(TEMPLATE_TEXT_MAX), form: z.literal(true).optional() }),
  z.strictObject({ slot: z.string().regex(SLOT_NAME), form: z.literal(true).optional() }),
]);

/** The instructions a template makes, with each slot filled. A slot it doesn't know (one an update took away) adds nothing. */
export function renderTemplate(pieces: readonly TemplatePiece[], slots: SlotValues = {}): string {
  let text = "";
  for (const piece of pieces) {
    if ("text" in piece) text += piece.text;
    else text += slots[piece.slot] ?? "";
  }
  return text;
}

/** A piece as plain data, the same whatever order its fields were written in. */
function pieceKey(piece: TemplatePiece): [string, string, boolean] {
  if ("text" in piece) return ["text", piece.text, !!piece.form];
  return ["slot", piece.slot, !!piece.form];
}

/** A template's own hash: of its pieces as they are, slots by name. */
export function templateHash(pieces: readonly TemplatePiece[]): string {
  return createHash("sha256").update(JSON.stringify(pieces.map(pieceKey))).digest("hex");
}

/** All the text of a template, its slots left out. */
export function templateTextLength(pieces: readonly TemplatePiece[]): number {
  let length = 0;
  for (const piece of pieces) {
    if ("text" in piece) length += piece.text.length;
  }
  return length;
}

/** Where the part asking for the form starts: a paragraph that says to return or reply with JSON. */
const FORM_START = /\n\n(?=Return ONLY |Reply with one JSON)/;
/** Where it ends: the rules after it, or the end. */
const FORM_END = "\n\nRules:";

/**
 * Instructions that are all fixed text, as a template: the part asking for the form marked. Put back together they are
 * the text as it was.
 */
export function constantTemplate(text: string): TemplatePiece[] {
  const start = FORM_START.exec(text);
  if (!start) return [{ text }];
  const formStart = start.index + 2;
  const endAt = text.indexOf(FORM_END, formStart);
  const formEnd = endAt < 0 ? text.length : endAt;
  const pieces: TemplatePiece[] = [{ text: text.slice(0, formStart) }, { text: text.slice(formStart, formEnd), form: true }];
  if (formEnd < text.length) pieces.push({ text: text.slice(formEnd) });
  return pieces;
}

/** The part asking for the form, as text with each slot by name: to tell whether a changed template kept it. */
function formOf(pieces: readonly TemplatePiece[]): string {
  let form = "";
  for (const piece of pieces) {
    if (!piece.form) continue;
    if ("text" in piece) form += piece.text;
    else form += `{${piece.slot}}`;
  }
  return form;
}

/** Has a changed template changed or taken away the part that asks for the form? */
export function formChanged(app: readonly TemplatePiece[], changed: readonly TemplatePiece[]): boolean {
  return formOf(app) !== formOf(changed);
}
