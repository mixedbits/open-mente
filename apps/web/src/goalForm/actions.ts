import * as api from "../api.ts";
import type { GoalInput, GoalSummary } from "../api.ts";
import { matchCourseFiles, type CourseOutline } from "../courseCsv.ts";
import { readFileText } from "../fileText.ts";
import { base64 } from "../phone/encoding.ts";
import { isScan, keepWithGoal, pdfProblem, pdfTitle, type ChosenPdf } from "../pdfChoice.ts";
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

/** A draft's scan has to be chosen again after a restart: without it, and with no text, the goal would have no document. */
const PDF_LOST = "The PDF of this draft has to be chosen again, above. Or press Go on without it.";

/** What the goal is left with when its PDF couldn't be kept. */
function withoutThePdf({ sourceText, wholePdf }: GoalFormState): string {
  if (!sourceText.trim()) return "Delete the goal and make it again: without the scan, its roadmap has no document to follow.";
  return `The roadmap will be planned from the text in the box${wholePdf ? ", and lessons won't have its pages or figures" : ""}.`;
}

/** The goal's PDF, once the goal exists: the file itself for planning, then, for material to learn from, what lessons use. */
async function keepDocument(form: GoalFormState, created: GoalSummary, pdf: ChosenPdf) {
  const { setReading, setDocProblem, onCreated, sourceText, pdfChoice, wholePdf } = form;
  const { name } = pdf.file;
  try {
    setReading(`Keeping ${name}…`);
    await keepWithGoal(created.goal.slug, pdf, sourceText, pdfChoice);
  } catch {
    // The goal stands, with the text in the box: say so before going on to it.
    setDocProblem({ goal: created, message: `Your goal is made, but ${name} couldn't be kept. ${withoutThePdf(form)}` });
    return;
  }
  // (A scan's pages have nothing for a lesson to find a concept by.)
  if (wholePdf && !isScan(pdf)) await keepPagesAndFigures(form, created, pdf);
  else onCreated(created);
}

/** What lessons teach from (D97): the document's pages, then its figures one by one. The goal stands if this fails; it says so. */
async function keepPagesAndFigures(form: GoalFormState, created: GoalSummary, pdf: ChosenPdf) {
  const { setReading, setDocProblem, onCreated } = form;
  const { name } = pdf.file;
  try {
    const { readCourseDocument } = await import("../pdfFigures.ts");
    setReading(`Reading ${name}…`);
    const doc = await readCourseDocument(await pdf.file.arrayBuffer(), (page, pages) => setReading(`Reading ${name}: page ${page} of ${pages}…`));
    await api.saveDocument(created.goal.slug, pdfTitle(pdf), doc.pages);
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
    if (notes.length) setDocProblem({ goal, message: `Your goal is made and ${name} is kept with it, but ${notes.join(", and ")}.` });
    else onCreated(goal);
  } catch {
    setDocProblem({ goal: created, message: `Your goal is made, but the pages and figures of ${name} couldn't be kept for lessons. If the roadmap is planned from text, that is the text in the box.` });
  }
}

/** A course given as a CSV (SC1): its roadmap draft, made by code from the rows. The goal stands if this fails; it says so. */
async function roadmapFromCsv(form: GoalFormState, created: GoalSummary, outline: CourseOutline) {
  const { setReading, setDocProblem, onCreated } = form;
  try {
    setReading("Making the roadmap from your CSV…");
    await api.roadmapFromCsv(created.goal.slug, outline);
  } catch (err) {
    setDocProblem({ goal: created, message: `Your goal is made, but its roadmap couldn't be made from the CSV: ${(err as Error).message} Build my roadmap on its page plans one from the CSV's text instead.` });
    return;
  }
  const lost = await keepCourseFiles(form, created.goal.slug, matchCourseFiles(outline, form.csvFiles).matched);
  // The goal is made: a failure now says so, not offering Create again (which would make it twice).
  const goal = await api.getGoal(created.goal.slug).catch(() => created);
  if (lost.length) setDocProblem({ goal, message: `Your goal and its roadmap are made, but ${lost.join(", ")} couldn't be kept: add ${lost.length === 1 ? "it" : "them"} on the course's page, on ${lost.length === 1 ? "its row" : "their rows"}.` });
  else onCreated(goal);
}

/**
 * The files chosen with the CSV that its rows name (SC2c): a PDF sent whole, another file as its text, kept for the
 * rows naming them until the learner downloads the course's resources. Says which couldn't be kept.
 */
async function keepCourseFiles(form: GoalFormState, slug: string, files: File[]): Promise<string[]> {
  const lost: string[] = [];
  for (const [i, file] of files.entries()) {
    form.setReading(`Keeping ${file.name} (${i + 1} of ${files.length})…`);
    try {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) await api.keepChosenCourseFile(slug, { name: file.name, data: base64(new Uint8Array(await file.arrayBuffer())) });
      else await api.keepChosenCourseFile(slug, { name: file.name, text: (await readFileText(file, 600_000)).text });
    } catch {
      lost.push(file.name);
    }
  }
  return lost;
}

/** What the goal form's buttons do: save it (create or update) and delete it. */
export function goalFormActions(form: GoalFormState, folderId: string, refreshFolders: () => void) {
  const { editing, learnerId, pdf, pdfChoice, pdfLost, sourceText, setBusy, setError, setReading, onCreated, onDeleted } = form;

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
    const csvProblem = !editing && form.csvCourse?.read.problems[0];
    const problem = pdfLost && !sourceText.trim() ? PDF_LOST : csvProblem ? `The course table: ${csvProblem}` : pdfProblem(pdf, sourceText, pdfChoice);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        onCreated(await api.updateGoal(editing.slug, goalPatch(form)));
        return;
      }
      const created = await api.createGoal({ ...newGoal(form), ...(folderId ? { folderId } : {}) });
      clearDraft(browserStorage(), learnerId);
      if (form.csvCourse) {
        await roadmapFromCsv(form, created, form.csvCourse.read.outline);
        return;
      }
      if (pdf && (sourceText.trim() || isScan(pdf))) {
        await keepDocument(form, created, pdf);
        return;
      }
      onCreated(created);
    } catch (err) {
      if (!editing && folderId && err instanceof api.ApiError && err.status === 404) refreshFolders();
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setReading(null);
    }
  }

  return { remove, submit };
}

export type GoalFormActions = ReturnType<typeof goalFormActions>;
