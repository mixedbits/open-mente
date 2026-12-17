import type { PromptChoice, PromptPiece, PromptToEdit, SentPiece } from "./api.ts";

// Building again with the prompt chosen (PX3, D137): the choice, and the editor's pieces and marks.

/** The control's three choices. "edit" opens the editor; it builds from there. */
export type ChoiceHow = "fresh" | "same" | "edit";

/** What was built from the prompt being chosen, as the hint names it. */
export type BuiltWhat = "lesson" | "draft" | "roadmap" | "additions" | "problems" | "worksheet" | "check" | "goals" | "suggestions" | "syllabus";

/** What **Same as last time** sends, by what was built: "the lesson you have was made from". */
const MADE_FROM: Record<BuiltWhat, string> = {
  lesson: "the lesson you have was made from",
  draft: "the draft you have was made from",
  roadmap: "the roadmap you have was made from",
  additions: "the additions you have were proposed with",
  problems: "the latest problems were written with",
  worksheet: "this worksheet was made from",
  check: "this check was made from",
  goals: "the goals you have were recommended with",
  suggestions: "the latest suggestions were made with",
  syllabus: "this subject's levels were last written with",
};

/** "Sam's", or "your" for a learner with no name. */
function whose(learnerName: string | null): string {
  if (!learnerName) return "your";
  return `${learnerName}'s`;
}

/** The line under the control: what the choice builds from. */
export function choiceHint(how: ChoiceHow, what: BuiltWhat, learnerName: string | null): string {
  if (how === "same") return `Exactly the prompt ${MADE_FROM[what]}.`;
  if (how === "edit") return "Opens the prompt, to change it before it is built.";
  // A subject's levels are every learner's: they aren't written from anyone's profile.
  if (what === "syllabus") return "From the subject and the levels to write now.";
  return `From the goal, ${whose(learnerName)} profile and your settings as they are now.`;
}

/** Whether **Same as last time** can be chosen: null while it is being found out. */
export type SameState = { available: true; recordId: number; version: number | null } | { available: false; reason: string } | null;

/** What the version there is says of **Same as last time**. */
export function sameState(last: PromptToEdit | null): SameState {
  if (!last) return null;
  if (!last.available) return { available: false, reason: last.reason };
  if (last.recordId === null) return { available: false, reason: "Nothing was kept of how this was made." };
  return { available: true, recordId: last.recordId, version: last.version };
}

/** What the build is asked for with: nothing for fresh (the request is as before), else the version's prompt. */
export function choiceToSend(how: ChoiceHow, same: SameState): PromptChoice | undefined {
  if (how === "same" && same?.available) return { how: "same", fromRecordId: same.recordId };
  return undefined;
}

/** A choice in the ⌄ beside a button that builds fresh (PX4), with what it says under it. */
export interface MenuChoice {
  how: "same" | "edit";
  label: string;
  hint: string;
  disabled: boolean;
}

/** What **Same as last time** says under it: what it sends, or why it can't be chosen. */
function sameMenuHint(same: SameState, what: BuiltWhat): string {
  if (!same) return "Looking for last time's prompt";
  if (!same.available) return same.reason;
  return choiceHint("same", what, null);
}

/** The ⌄'s choices: **Same as last time** (at once), and **Edit the prompt…** (opens the editor) where it is ever offered (`editable`; not for a check). */
export function promptMenuChoices(same: SameState, noEdit: string | null, what: BuiltWhat, editable: boolean): MenuChoice[] {
  const choices: MenuChoice[] = [{ how: "same", label: "Same as last time", hint: sameMenuHint(same, what), disabled: !same?.available }];
  if (editable) choices.push({ how: "edit", label: "Edit the prompt…", hint: noEdit ?? choiceHint("edit", what, null), disabled: !!noEdit });
  return choices;
}

/** A piece in the editor: text with what it started as, or material that can be removed and put back. */
export type EditorPiece = { kind: "text"; text: string; original: string } | { kind: "material"; hash: string; label: string; words: number; removed: boolean };

export interface EditorPrompt {
  system: EditorPiece[];
  user: EditorPiece[];
}

export function editorPieces(pieces: PromptPiece[]): EditorPiece[] {
  return pieces.map((p) => {
    if ("text" in p) return { kind: "text", text: p.text, original: p.text };
    return { kind: "material", hash: p.material, label: p.label, words: p.words, removed: false };
  });
}

function pieceChanged(p: EditorPiece): boolean {
  if (p.kind === "text") return p.text !== p.original;
  return p.removed;
}

/** Has anything been changed from the prompt it started from? */
export function isChanged(prompt: EditorPrompt): boolean {
  return [...prompt.system, ...prompt.user].some(pieceChanged);
}

/** **Undo my changes**: every piece as it started. */
export function undone(pieces: EditorPiece[]): EditorPiece[] {
  return pieces.map((p) => {
    if (p.kind === "text") return { ...p, text: p.original };
    return { ...p, removed: false };
  });
}

/** The pieces with one text changed. */
export function withText(pieces: EditorPiece[], at: number, text: string): EditorPiece[] {
  return pieces.map((p, i) => (i === at && p.kind === "text" ? { ...p, text } : p));
}

/** The pieces with one block of material removed, or put back. */
export function withMaterialToggled(pieces: EditorPiece[], at: number): EditorPiece[] {
  return pieces.map((p, i) => (i === at && p.kind === "material" ? { ...p, removed: !p.removed } : p));
}

/** The pieces as they are sent: text as typed, material by its hash, what was removed left out. */
export function sentPieces(pieces: EditorPiece[]): SentPiece[] {
  const out: SentPiece[] = [];
  for (const p of pieces) {
    if (p.kind === "text") out.push({ text: p.text });
    else if (!p.removed) out.push({ material: p.hash });
  }
  return out;
}

/** A run of words in the marks of what changed: as it was, added, or removed. */
export interface DiffPart {
  kind: "same" | "added" | "removed";
  text: string;
}

/** Words and the spaces between them, each apart, so that the parts joined are the text. */
function words(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

/** Past this many word pairs, the changed middle is shown as removed, then added, rather than compared word by word. */
const DIFF_CELLS = 400_000;

function pushPart(parts: DiffPart[], kind: DiffPart["kind"], text: string): void {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last?.kind === kind) last.text += text;
  else parts.push({ kind, text });
}

/** The words that differ in the middle, compared by their longest common run of words. */
function diffMiddle(a: string[], b: string[], parts: DiffPart[]): void {
  if (a.length * b.length > DIFF_CELLS) {
    pushPart(parts, "removed", a.join(""));
    pushPart(parts, "added", b.join(""));
    return;
  }
  // common[i][j]: the longest common run of a from i and b from j.
  const common: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      if (a[i] === b[j]) common[i]![j] = common[i + 1]![j + 1]! + 1;
      else common[i]![j] = Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pushPart(parts, "same", a[i]!);
      i++;
      j++;
    } else if (common[i + 1]![j]! >= common[i]![j + 1]!) {
      pushPart(parts, "removed", a[i]!);
      i++;
    } else {
      pushPart(parts, "added", b[j]!);
      j++;
    }
  }
  pushPart(parts, "removed", a.slice(i).join(""));
  pushPart(parts, "added", b.slice(j).join(""));
}

/** What changed from `before` to `after`, word by word: added text and removed text marked. */
export function wordDiff(before: string, after: string): DiffPart[] {
  const a = words(before);
  const b = words(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const parts: DiffPart[] = [];
  pushPart(parts, "same", a.slice(0, start).join(""));
  diffMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end), parts);
  pushPart(parts, "same", a.slice(a.length - end).join(""));
  return parts;
}

/** Words and spaces of unchanged text kept on each side of a change, when the marks are shown: about eight words. */
const CONTEXT_WORDS = 16;

/** The marks with long unchanged runs cut to the words next to a change ("…" for the rest). */
export function aroundChanges(parts: DiffPart[]): DiffPart[] {
  return parts.map((part, i) => {
    if (part.kind !== "same") return part;
    const run = words(part.text);
    if (run.length <= CONTEXT_WORDS * 2) return part;
    let head = run.slice(0, CONTEXT_WORDS).join("");
    let tail = run.slice(-CONTEXT_WORDS).join("");
    if (i === 0) head = "";
    if (i === parts.length - 1) tail = "";
    return { kind: "same", text: `${head}… ${tail}` };
  });
}
