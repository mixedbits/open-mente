import * as api from "../api.ts";
import type { GoalInput, GoalSummary } from "../api.ts";
import { browserStorage, clearDraft } from "./draft.ts";
import type { GoalFormState } from "./state.ts";

/** What saving an edited goal sends: its scope only while the roadmap isn't started, and a rebuild when the scope changed. */
function goalPatch(form: GoalFormState): Parameters<typeof api.updateGoal>[1] {
  const { started, scope, rescoped, why, deadline, hours, mode, grade, dated, noOutsideHelp } = form;
  return {
    ...(started ? {} : scope),
    ...(rescoped ? { rebuild: true } : {}),
    why: why.trim() || null,
    deadline: deadline || null,
    weeklyHours: hours,
    mode,
    grade: grade || null,
    ...(dated ? { integrity: noOutsideHelp ? "no_outside_help" : "feedback" } : {}),
  };
}

/** What creating a goal sends. */
function newGoal(form: GoalFormState): GoalInput {
  const { kind, statement, why, deadline, hours, start, startNote, target, targetNote, mode, grade, sourceText, dated, noOutsideHelp } = form;
  return {
    kind,
    statement: statement.trim(),
    why: why.trim() || null,
    deadline: deadline || null,
    weeklyHours: hours,
    selfEstimate: start,
    selfEstimateNote: startNote.trim() || null,
    targetLevel: target,
    targetNote: targetNote.trim() || null,
    mode,
    grade: grade || null,
    sourceText: sourceText.trim() || null,
    ...(dated ? { integrity: noOutsideHelp ? "no_outside_help" : "feedback" } : {}),
  };
}

/** The course document, whole: its pages, then its figures one by one. The goal stands if this fails; it says so. */
async function keepDocument(form: GoalFormState, created: GoalSummary, pdf: File) {
  const { setReading, setDocProblem, onCreated } = form;
  try {
    const { readCourseDocument } = await import("../pdfFigures.ts");
    setReading(`Reading ${pdf.name}…`);
    const doc = await readCourseDocument(await pdf.arrayBuffer(), (page, pages) => setReading(`Reading ${pdf.name}: page ${page} of ${pages}…`));
    await api.saveDocument(created.goal.slug, pdf.name.replace(/\.[^.]+$/, ""), doc.pages);
    let lost = 0;
    for (const [i, figure] of doc.figures.entries()) {
      setReading(`Keeping its figures: ${i + 1} of ${doc.figures.length}…`);
      await api.addFigure(created.goal.slug, figure).catch(() => lost++);
    }
    const goal = await api.getGoal(created.goal.slug);
    const notes = [
      lost ? `${lost} of its ${doc.figures.length} figures couldn't be kept` : null,
      doc.cut ? `its last ${doc.cut} pages are past the ${doc.pages.length} a document keeps` : null,
    ].filter(Boolean);
    if (notes.length) setDocProblem({ goal, message: `Your goal is made and ${pdf.name} is kept with it, but ${notes.join(", and ")}.` });
    else onCreated(goal);
  } catch {
    // The goal stands, with the first part of the document as its text: say so before going on to it.
    setDocProblem({ goal: created, message: `Your goal is made, but ${pdf.name} couldn't be kept whole with its figures. The roadmap will be planned from the text in the box (its first part), and lessons won't have its pages or figures.` });
  }
}

/** What the goal form's buttons do: save it (create or update) and delete it. */
export function goalFormActions(form: GoalFormState) {
  const { editing, learnerId, wholePdf, pdf, sourceText, setBusy, setError, setReading, onCreated, onDeleted } = form;

  async function remove() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteGoal(editing.slug);
      onDeleted?.();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        onCreated(await api.updateGoal(editing.slug, goalPatch(form)));
        return;
      }
      const created = await api.createGoal(newGoal(form));
      clearDraft(browserStorage(), learnerId);
      if (wholePdf && pdf && sourceText.trim()) {
        await keepDocument(form, created, pdf);
        return;
      }
      onCreated(created);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setReading(null);
    }
  }

  return { remove, submit };
}

export type GoalFormActions = ReturnType<typeof goalFormActions>;
