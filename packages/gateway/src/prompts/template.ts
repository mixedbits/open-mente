import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * A kind's instructions as a template (PX5, D137): fixed text, and named slots where the app puts the parts it adds for
 * each build (a lesson's rules for its subject, its figures). `form`: the part that tells the model the form to answer
 * in, which the app reads; it is shown marked, and changing it may leave the app unable to read the answer. `locked`:
 * the app's, which a changed template keeps as it is (a lesson's parts about its check questions, which measure the
 * learner).
 */
export type TemplatePiece = { text: string; form?: true; locked?: true } | { slot: string; form?: true; locked?: true };

/** What the app puts in each slot for one build. A slot it has nothing for is left empty. */
export type SlotValues = Readonly<Record<string, string>>;

/** The most text a changed template may have. */
export const TEMPLATE_TEXT_MAX = 100_000;
/** The most pieces a changed template may have. */
export const TEMPLATE_PIECES_MAX = 200;

const SLOT_NAME = /^[a-z][a-z ]{0,39}$/;

export const TemplatePieceSchema = z.union([
  z.strictObject({ text: z.string().max(TEMPLATE_TEXT_MAX), form: z.literal(true).optional(), locked: z.literal(true).optional() }),
  z.strictObject({ slot: z.string().regex(SLOT_NAME), form: z.literal(true).optional(), locked: z.literal(true).optional() }),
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
function pieceKey(piece: TemplatePiece): [string, string, boolean, boolean] {
  if ("text" in piece) return ["text", piece.text, !!piece.form, !!piece.locked];
  return ["slot", piece.slot, !!piece.form, !!piece.locked];
}

function samePiece(a: TemplatePiece, b: TemplatePiece): boolean {
  return JSON.stringify(pieceKey(a)) === JSON.stringify(pieceKey(b));
}

/**
 * Why a changed template can't be kept for its locked pieces, or null when it can: each of the app's is there once, as
 * it is, and nothing else is marked locked.
 */
export function lockedProblem(app: readonly TemplatePiece[], pieces: readonly TemplatePiece[]): string | null {
  const locked = app.filter((p) => p.locked);
  for (const piece of locked) {
    const times = pieces.filter((p) => samePiece(p, piece)).length;
    if (times !== 1) return "The app's parts for check questions must stay in the instructions, once each, as they are.";
  }
  const others = pieces.filter((p) => p.locked && !locked.some((l) => samePiece(l, p)));
  if (others.length) return "Only the app's parts for check questions are locked, and they can't be changed.";
  return null;
}

/** Where a locked piece of the app's goes in a changed template: after the app piece before it that is there, else before the one after it. */
function lockedPlace(app: readonly TemplatePiece[], at: number, pieces: readonly TemplatePiece[]): number {
  for (let i = at - 1; i >= 0; i--) {
    const found = pieces.findIndex((p) => samePiece(p, app[i]!));
    if (found >= 0) return found + 1;
  }
  for (let i = at + 1; i < app.length; i++) {
    const found = pieces.findIndex((p) => samePiece(p, app[i]!));
    if (found >= 0) return found;
  }
  return pieces.length;
}

/**
 * A changed template with the app's locked pieces as they are now: one that is missing (a template kept before, an
 * update that added one) is put back at its place, and one that isn't the app's any more is left out.
 */
export function withAppLocked(app: readonly TemplatePiece[], pieces: readonly TemplatePiece[]): TemplatePiece[] {
  const out = pieces.filter((p) => !p.locked || app.some((a) => a.locked && samePiece(a, p)));
  app.forEach((piece, at) => {
    if (!piece.locked || out.some((p) => samePiece(p, piece))) return;
    out.splice(lockedPlace(app, at, out), 0, piece);
  });
  return out;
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
