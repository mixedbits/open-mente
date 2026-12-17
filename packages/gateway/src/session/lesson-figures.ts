import { z } from "zod";
import { blockProblems, GEOMETRY_FENCE } from "../draw/figure-check.ts";
import { recordCodeStep } from "../models/build-record.ts";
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

/** Each text of the lesson, rewritten by `edit` (the same order every time). */
function mapLessonText(lesson: Lesson, edit: (text: string) => string): Lesson {
  return {
    ...lesson,
    intro: edit(lesson.intro),
    ...(lesson.explore ? { explore: lesson.explore.map(edit) } : {}),
    sections: lesson.sections.map((s) => ({ ...s, body: edit(s.body), ...(s.rule ? { rule: edit(s.rule) } : {}), ...(s.note ? { note: edit(s.note) } : {}) })),
    workedExamples: lesson.workedExamples.map((e) => ({ ...e, problem: edit(e.problem), steps: edit(e.steps) })),
    keyIdeas: lesson.keyIdeas.map(edit),
    commonMistakes: lesson.commonMistakes.map(edit),
  };
}

/** The lesson's figures, in order. */
function figuresIn(lesson: Lesson): Found[] {
  const found: Found[] = [];
  mapLessonText(lesson, (text) => {
    for (const m of text.matchAll(GEOMETRY_FENCE)) found.push({ block: m[1]!, problems: blockProblems(m[1]!) });
    return text;
  });
  return found;
}

const agrees = (f: Found) => f.problems !== null && f.problems.length === 0;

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

/** A figure's labels (what follows a statement's ":"), sorted: the words the lesson's text relies on. */
function labelsOf(block: string): string {
  const labels = block
    .split("\n")
    .filter((line) => line.includes(":") && !/^\s*title:/i.test(line))
    .map((line) => line.slice(line.indexOf(":") + 1).trim());
  return labels.sort().join("\n");
}

/** A fix is used only when it agrees and keeps the figure's labels: one that changed a label to match the drawing would disagree with the text. */
function usableFix(original: string, fix: string | undefined): fix is string {
  if (!fix) return false;
  return blockProblems(fix)?.length === 0 && labelsOf(fix) === labelsOf(original);
}

/** The writer's corrections, by figure number (counted from 1 over all the lesson's figures). */
async function askForFixes(deps: LlmDeps, lesson: Lesson, found: Found[]): Promise<Map<number, string>> {
  const sent = found.map((f, i) => ({ f, n: i + 1 })).filter(({ f }) => !agrees(f));
  const user = `Lesson: ${lesson.title}\n\n${sent.map(({ f, n }) => figureForFix(f, n)).join("\n\n")}\n\nJSON only.`;
  const fixes = new Map<number, string>();
  try {
    const { value } = await jsonCall(deps, "tutor", "lesson", FIX_SYSTEM, user, FixSchema, { maxTokens: 6000 });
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
function figuresFound(total: number, agreed: number, fixed: number, removed: number): string {
  const parts = [`${agreed} of ${total} agreed`];
  if (fixed) parts.push(`${fixed} fixed`);
  if (removed) parts.push(`${removed} taken out`);
  return `Figures checked: ${parts.join("; ")}.`;
}

/** The lesson with its figures checked: fixed once by the writer where they disagree, taken out where they still do. */
export async function checkLessonFigures(deps: LlmDeps, lesson: Lesson): Promise<Lesson> {
  const found = figuresIn(lesson);
  if (!found.length) return lesson;
  const agreed = found.filter(agrees).length;
  if (agreed === found.length) {
    recordCodeStep("Check the figures", figuresFound(found.length, agreed, 0, 0));
    return lesson;
  }
  const fixes = await askForFixes(deps, lesson, found);
  let fixed = 0;
  let removed = 0;
  let n = 0;
  const checked = mapLessonText(lesson, (text) => {
    const next = text.replace(GEOMETRY_FENCE, (whole) => {
      n += 1;
      if (agrees(found[n - 1]!)) return whole;
      const fix = fixes.get(n);
      if (usableFix(found[n - 1]!.block, fix)) {
        fixed += 1;
        return `\`\`\`geometry\n${fix}\`\`\``;
      }
      removed += 1;
      return "";
    });
    // A figure taken out leaves no gap of blank lines behind.
    return next === text ? text : next.replace(/\n{3,}/g, "\n\n").trim();
  });
  recordCodeStep("Check the figures", figuresFound(found.length, agreed, fixed, removed));
  return checked;
}
