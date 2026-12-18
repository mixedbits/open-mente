import type { PromptKindView, TemplatePiece } from "./api.ts";

// Settings → Prompts (PX5, D137): each kind's instructions, changed for every later fresh build, and put back.

/** "The app's" or "Yours", as each kind's row is tagged. */
export function kindTag(kind: PromptKindView): "The app's" | "Yours" {
  if (kind.yours) return "Yours";
  return "The app's";
}

/** The instructions a kind uses now: the changed ones, if any, else the app's. */
export function inUse(kind: PromptKindView): TemplatePiece[] {
  return kind.yours?.pieces ?? kind.app;
}

/** A piece in the template editor: text with what it started as, or a slot the app fills, which can be left out and put back. */
export type TemplateEditorPiece =
  | { kind: "text"; text: string; original: string; form: boolean; locked: boolean }
  | { kind: "slot"; name: string; removed: boolean; form: boolean; locked: boolean };

export function templateEditor(pieces: readonly TemplatePiece[]): TemplateEditorPiece[] {
  return pieces.map((p) => {
    if ("text" in p) return { kind: "text", text: p.text, original: p.text, form: !!p.form, locked: !!p.locked };
    return { kind: "slot", name: p.slot, removed: false, form: !!p.form, locked: !!p.locked };
  });
}

/** A piece's marks as it is saved: the part asking for the form, and the app's locked parts. */
function marks(p: TemplateEditorPiece): { form?: true; locked?: true } {
  const out: { form?: true; locked?: true } = {};
  if (p.form) out.form = true;
  if (p.locked) out.locked = true;
  return out;
}

/** The template as it is saved: text as typed, the slots kept, the part asking for the form still marked. */
export function sentTemplate(pieces: readonly TemplateEditorPiece[]): TemplatePiece[] {
  const out: TemplatePiece[] = [];
  for (const p of pieces) {
    if (p.kind === "slot" && p.removed) continue;
    if (p.kind === "text") out.push({ text: p.text, ...marks(p) });
    else out.push({ slot: p.name, ...marks(p) });
  }
  return out;
}

/** The editor's pieces with one text changed (not one of the app's locked parts). */
export function withTemplateText(pieces: readonly TemplateEditorPiece[], at: number, text: string): TemplateEditorPiece[] {
  return pieces.map((p, i) => (i === at && p.kind === "text" && !p.locked ? { ...p, text } : p));
}

/** The editor's pieces with one slot left out, or put back where it was (not one of the app's locked parts). */
export function withSlotToggled(pieces: readonly TemplateEditorPiece[], at: number): TemplateEditorPiece[] {
  return pieces.map((p, i) => (i === at && p.kind === "slot" && !p.locked ? { ...p, removed: !p.removed } : p));
}

/** The kind's slots not in the template at all (left out when it was saved), to be put back at its end. */
export function slotsLeftOut(kind: PromptKindView, pieces: readonly TemplateEditorPiece[]): string[] {
  const there = new Set(pieces.flatMap((p) => (p.kind === "slot" ? [p.name] : [])));
  return kind.slots.map((s) => s.name).filter((name) => !there.has(name));
}

/** The editor's pieces with a slot that was left out put back, at the end. */
export function withSlotAdded(pieces: readonly TemplateEditorPiece[], name: string): TemplateEditorPiece[] {
  return [...pieces, { kind: "slot", name, removed: false, form: false, locked: false }];
}

/** Has anything been changed from what the editor opened with? */
export function templateChanged(pieces: readonly TemplateEditorPiece[], opened: readonly TemplatePiece[]): boolean {
  return JSON.stringify(sentTemplate(pieces)) !== JSON.stringify(sentTemplate(templateEditor(opened)));
}

/** The part asking for the form, as text with each slot by name. */
function formText(pieces: readonly TemplatePiece[]): string {
  let text = "";
  for (const p of pieces) {
    if (!p.form) continue;
    text += "text" in p ? p.text : `{${p.slot}}`;
  }
  return text;
}

/** Was the part asking for the form changed or taken away, from the app's? The app may then not read the answer. */
export function formChanged(app: readonly TemplatePiece[], pieces: readonly TemplatePiece[]): boolean {
  return formText(app) !== formText(pieces);
}

/** A template as text, each slot by its name in braces: as it is compared. */
export function templateText(pieces: readonly TemplatePiece[]): string {
  return pieces.map((p) => ("text" in p ? p.text : `{${p.slot}}`)).join("");
}

/** What **Compare** shows: the app's before and now (after an update), and the app's now against yours. */
export interface Comparison {
  /** The app's when yours were changed, and the app's now; null when the app's haven't changed since. */
  update: { before: string; now: string } | null;
  /** The app's now, and yours. */
  yours: { app: string; yours: string } | null;
}

export function comparison(kind: PromptKindView): Comparison {
  const now = templateText(kind.app);
  if (!kind.yours) return { update: null, yours: null };
  const update = kind.yours.updated ? { before: templateText(kind.yours.base), now } : null;
  return { update, yours: { app: now, yours: templateText(kind.yours.pieces) } };
}

/** The line on a kind changed here whose app instructions an update changed since. */
export function updatedNotice(kind: PromptKindView): string | null {
  if (!kind.yours?.updated) return null;
  return `The app's ${kind.noun} prompt was updated since you changed it.`;
}

/** The kinds by their group, in the order they come. */
export function byGroup(kinds: readonly PromptKindView[]): { group: string; kinds: PromptKindView[] }[] {
  const groups: { group: string; kinds: PromptKindView[] }[] = [];
  for (const kind of kinds) {
    const last = groups[groups.length - 1];
    if (last && last.group === kind.group) last.kinds.push(kind);
    else groups.push({ group: kind.group, kinds: [kind] });
  }
  return groups;
}

/** What a text box of the template is called, each its own: "Instructions, part 2", "The part asking for the form, part 3". */
export function textLabel(piece: Extract<TemplateEditorPiece, { kind: "text" }>, at: number): string {
  if (piece.form) return `The part asking for the form, part ${at + 1}`;
  return `Instructions, part ${at + 1}`;
}
