import { z } from "zod";
import { figureDisagreements, parseGeometry } from "../draw/geometry.ts";
import { GEOMETRY_BLOCK } from "../draw/geometry-blocks.ts";
import { recordCodeStep, withStepLabel } from "../models/build-record.ts";
import { jsonCall, type LlmDeps } from "./llm.ts";
import type { Lesson } from "./lesson-schema.ts";

/**
 * A lesson's geometry figures agree with what they state (GM3). Every figure in its text is checked by code; when any
 * disagrees, the writer is asked once to fix those figures, and a figure that still disagrees (or can't be drawn) is
 * taken out of the lesson, its text left as it is.
 */

const FIX_SYSTEM = `You fix geometry figures in a lesson. Each figure is a geometry block the app draws to scale from its statements, and code found that its drawing doesn't agree with what it states.

Reply with one JSON object in a \`\`\`json code block:
{"figures": [ { "figure": 1, "block": "the corrected statements of figure 1, one a line, without the fence" } ]}

Rules:
- Keep each figure's labels: the lesson's text relies on them. Move its points so that the drawing agrees with them (a side labelled 8 cm twice as long as one labelled 4 cm, a right angle at 90°, sides marked equal drawn equal).
- Use only the statements already in the figures, in the same grammar. Change nothing else.
- Give every figure you were sent, by its number.`;

const FixSchema = z.object({
  figures: z.array(z.object({ figure: z.coerce.number().int(), block: z.string().max(6000) })).max(20),
});

/** A figure in the lesson: its statements, and what is wrong with it (null: it can't be drawn). */
interface Found {
  block: string;
  problems: string[] | null;
}

/** What becomes of a figure: it agrees, the writer's fix takes its place, or it is taken out. */
type Outcome = { kind: "agrees" } | { kind: "fixed"; block: string } | { kind: "out" };

/** The shortest texts LessonSchema takes: a figure taken out can't leave one shorter. */
const INTRO_MIN = 10;
const BODY_MIN = 10;
const EXAMPLE_MIN = 5;
const SHORT_MIN = 3;

/** Where a figure was taken out, before the blank lines around it are closed up. */
const GAP = "\u0000";

/** Where one block's drawing disagrees with what it states (empty when it agrees), or null when nothing in it can be drawn. */
function blockProblems(block: string): string[] | null {
  const fig = parseGeometry(block);
  return fig ? figureDisagreements(fig) : null;
}

/** Every text of the lesson a figure can be in. */
function lessonTexts(lesson: Lesson): string[] {
  return [
    lesson.intro,
    ...(lesson.explore ?? []),
    ...lesson.sections.flatMap((s) => [s.body, s.rule ?? "", s.note ?? ""]),
    ...lesson.workedExamples.flatMap((e) => [e.problem, e.steps]),
    ...lesson.keyIdeas,
    ...lesson.commonMistakes,
  ];
}

/** The lesson's figures, each once. */
function figuresIn(lesson: Lesson): Found[] {
  const blocks = new Set(lessonTexts(lesson).flatMap((text) => [...text.matchAll(GEOMETRY_BLOCK)].map((m) => m[1]!)));
  return [...blocks].map((block) => ({ block, problems: blockProblems(block) }));
}

const agrees = (f: Found) => f.problems !== null && f.problems.length === 0;
const fenced = (block: string) => `\`\`\`geometry\n${block}\`\`\``;

/** The blank lines where a figure was taken out closed up: one paragraph break between the text around it, none at an end. */
function closeGaps(text: string): string {
  return text.replace(/\n*\u0000\n*/g, (gap: string, at: number) => {
    const atEdge = at === 0 || at + gap.length === text.length;
    return atEdge ? "" : "\n\n";
  });
}

/** A text with its figures' outcomes: fixes in place, and the figures taken out removed (`cut`) or left as they were. */
function withOutcomes(text: string, outcomes: Map<string, Outcome>, cut: boolean): string {
  const next = text.replace(GEOMETRY_BLOCK, (whole: string, block: string) => {
    const outcome = outcomes.get(block);
    if (outcome?.kind === "fixed") return fenced(outcome.block);
    if (outcome?.kind === "out" && cut) return GAP;
    return whole;
  });
  return closeGaps(next);
}

/** Something edited both ways: `cut` is null when taking its figures out would leave a text too short. */
interface Edited<T> {
  cut: T | null;
  kept: T;
}

function editText(text: string, min: number, outcomes: Map<string, Outcome>): Edited<string> {
  const cut = withOutcomes(text, outcomes, true);
  return { cut: cut.trim().length >= min ? cut : null, kept: withOutcomes(text, outcomes, false) };
}

/** A section: one whose body would be left too short is dropped; a rule or note that would be is left out. */
function editSection(s: Lesson["sections"][number], outcomes: Map<string, Outcome>): Edited<Lesson["sections"][number]> {
  const body = editText(s.body, BODY_MIN, outcomes);
  const notes = {
    ...(s.rule ? { rule: editText(s.rule, SHORT_MIN, outcomes).cut } : {}),
    ...(s.note ? { note: editText(s.note, SHORT_MIN, outcomes).cut } : {}),
  };
  const cut = body.cut === null ? null : { ...s, body: body.cut, ...notes };
  return { cut, kept: { ...s, body: body.kept, ...notes } };
}

function editExample(e: Lesson["workedExamples"][number], outcomes: Map<string, Outcome>): Edited<Lesson["workedExamples"][number]> {
  const problem = editText(e.problem, EXAMPLE_MIN, outcomes);
  const steps = editText(e.steps, EXAMPLE_MIN, outcomes);
  const cut = problem.cut === null || steps.cut === null ? null : { ...e, problem: problem.cut, steps: steps.cut };
  return { cut, kept: { ...e, problem: problem.kept, steps: steps.kept } };
}

/**
 * A list's items with their figures taken out: an item that would be left too short is dropped. When a list the lesson
 * needs (`required`) would be left with none, its items keep their figures instead.
 */
function editItems<T>(items: readonly T[], edit: (item: T) => Edited<T>, required: boolean): T[] {
  const edited = items.map(edit);
  const left = edited.flatMap((e) => (e.cut === null ? [] : [e.cut]));
  if (left.length || !required) return left;
  return edited.map((e) => e.kept);
}

/** The lesson with each figure's outcome. */
function applyOutcomes(lesson: Lesson, outcomes: Map<string, Outcome>): Lesson {
  const intro = editText(lesson.intro, INTRO_MIN, outcomes);
  const short = (text: string) => editText(text, SHORT_MIN, outcomes);
  return {
    ...lesson,
    intro: intro.cut ?? intro.kept,
    ...(lesson.explore ? { explore: editItems(lesson.explore, short, false) } : {}),
    sections: editItems(lesson.sections, (s) => editSection(s, outcomes), true),
    workedExamples: editItems(lesson.workedExamples, (e) => editExample(e, outcomes), false),
    keyIdeas: editItems(lesson.keyIdeas, short, true),
    commonMistakes: editItems(lesson.commonMistakes, short, false),
  };
}

/** A figure as the writer is sent it: its number, its statements and what is wrong. */
function figureForFix(f: Found, n: number): string {
  const wrong = f.problems === null ? "- nothing in it can be drawn" : f.problems.map((p) => `- ${p}`).join("\n");
  return `Figure ${n}:\n\`\`\`geometry\n${f.block.trim()}\n\`\`\`\nWhat is wrong:\n${wrong}`;
}

/** A corrected block as the writer gave it, without a fence around it; null when it can't stand in the lesson's text. */
function correctedBlock(raw: string): string | null {
  const block = raw.replace(/^\s*```geometry[ \t]*\n/i, "").replace(/\n?```\s*$/, "").trim();
  if (!block || block.includes("```")) return null;
  return `${block}\n`;
}

/** A figure's statements other than where its points are, each with its spaces evened out, sorted: what a fix must keep. */
function statementsOf(block: string): string {
  const pointDefinition = /^[A-Z][0-9']{0,2}\s*=/;
  const statements = block
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line && !pointDefinition.test(line));
  return statements.sort().join("\n");
}

/**
 * A fix is used only when it agrees and changes nothing but where its points are: one that changed a label to match the
 * drawing would disagree with the text, and one that dropped a mark (a right angle) would agree by saying less.
 */
function usableFix(original: string, fix: string | undefined): fix is string {
  if (!fix) return false;
  return blockProblems(fix)?.length === 0 && statementsOf(fix) === statementsOf(original);
}

/** The writer's corrections, by figure number (counted from 1 over all the lesson's figures). */
async function askForFixes(deps: LlmDeps, lesson: Lesson, found: Found[]): Promise<Map<number, string>> {
  const sent = found.map((f, i) => ({ f, n: i + 1 })).filter(({ f }) => !agrees(f));
  const user = `Lesson: ${lesson.title}\n\n${sent.map(({ f, n }) => figureForFix(f, n)).join("\n\n")}\n\nJSON only.`;
  const fixes = new Map<number, string>();
  try {
    const { value } = await withStepLabel("Fix the figures", () => jsonCall(deps, "tutor", "figures", FIX_SYSTEM, user, FixSchema, { maxTokens: 6000 }));
    for (const fix of value.figures) {
      const block = correctedBlock(fix.block);
      if (block && sent.some(({ n }) => n === fix.figure)) fixes.set(fix.figure, block);
    }
  } catch (err) {
    // The figures couldn't be fixed: those that disagree are taken out.
    if (deps.signal?.aborted) throw err;
  }
  return fixes;
}

/** What checking the figures found, as the record of the build says it (PX1). */
function figuresFound(total: number, agreed: number, fixed: number, removed: number, left: number): string {
  const parts = [`${agreed} of ${total} agreed`];
  if (fixed) parts.push(`${fixed} fixed`);
  if (removed) parts.push(`${removed} taken out`);
  if (left) parts.push(`${left} left in, as taking it out would empty the lesson`);
  return `Figures checked: ${parts.join("; ")}.`;
}

/** What became of each figure, given the writer's fixes (by figure number, from 1). */
function outcomesOf(found: Found[], fixes: Map<number, string>): Map<string, Outcome> {
  const outcomes = new Map<string, Outcome>();
  found.forEach((f, i) => {
    const fix = fixes.get(i + 1);
    if (agrees(f)) outcomes.set(f.block, { kind: "agrees" });
    else if (usableFix(f.block, fix)) outcomes.set(f.block, { kind: "fixed", block: fix });
    else outcomes.set(f.block, { kind: "out" });
  });
  return outcomes;
}

/**
 * A lesson changed in its conversation (LC1): only the figures in the text that changed (`texts`) are checked, as at
 * build time. The figures that were already there are left as they are.
 */
export async function checkChangedFigures<L extends Omit<Lesson, "checkQuestions">>(deps: LlmDeps, lesson: L, texts: readonly string[]): Promise<L> {
  const blocks = new Set(texts.flatMap((text) => [...text.matchAll(GEOMETRY_BLOCK)].map((m) => m[1]!)));
  const found = [...blocks].map((block) => ({ block, problems: blockProblems(block) }));
  if (found.every(agrees)) return lesson;
  // (Its check questions aren't read: the edits spread each part, so a proved lesson's own fields stay as they are.)
  const asWritten = lesson as unknown as Lesson;
  return applyOutcomes(asWritten, outcomesOf(found, await askForFixes(deps, asWritten, found))) as unknown as L;
}

/** The lesson with its figures checked: fixed once by the writer where they disagree, taken out where they still do. */
export async function checkLessonFigures(deps: LlmDeps, lesson: Lesson): Promise<Lesson> {
  const found = figuresIn(lesson);
  if (!found.length) return lesson;
  const agreed = found.filter(agrees).length;
  if (agreed === found.length) {
    recordCodeStep("Check the figures", figuresFound(found.length, agreed, 0, 0, 0));
    return lesson;
  }
  const outcomes = outcomesOf(found, await askForFixes(deps, lesson, found));
  const checked = applyOutcomes(lesson, outcomes);
  // Counted from the lesson as it now is: a figure whose text had to keep it is left in.
  const texts = lessonTexts(checked).join("\n");
  const out = found.filter((f) => outcomes.get(f.block)?.kind === "out");
  const left = out.filter((f) => texts.includes(f.block)).length;
  const fixed = [...outcomes.values()].filter((o) => o.kind === "fixed").length;
  recordCodeStep("Check the figures", figuresFound(found.length, agreed, fixed, out.length - left, left));
  return checked;
}
