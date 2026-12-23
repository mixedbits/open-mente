import { useEffect, useRef, useState } from "react";
import type { ExtensionView, Goal, GoalInput, GoalKind, GoalSummary, Grade } from "../api.ts";
import { guessRoles, readCourse, readCsvTable, type CsvRole } from "../courseCsv.ts";
import { gradeInText } from "../gradeInText.ts";
import type { ChosenPdf } from "../pdfChoice.ts";
import { useChosenPdfChoice } from "../PdfOptions.tsx";
import { blankDraft, browserStorage, clearDraft, isBlank, keepCsvFiles, keepPdf, keptCsvFiles, keptPdf, readDraft, writeDraft, type GoalDraft } from "./draft.ts";

export interface GoalFormProps {
  first: boolean;
  weeklyHours: number;
  /** The learner a new goal is for: their draft of it is kept until it is created or cleared. */
  learnerId?: string;
  /** The grade of the learner the goal is for, if they have one: what "the learner's grade" means in the grade menu. */
  learnerGrade?: Grade | null;
  /** Edit an existing goal instead of creating one. */
  editing?: Goal;
  /** The editing goal's roadmap: none approved yet, approved but unstarted (can be rebuilt), or started. */
  roadmap?: "none" | "unstarted" | "started";
  /** Additions proposed for a higher target, waiting for review (started goals). */
  extension?: ExtensionView | null;
  /** The target was raised: reload the goal. */
  onRaised?: () => void;
  /** Additions were proposed or discarded: refresh the goal without leaving this page. */
  onProposalChanged?: () => void;
  onCreated: (g: GoalSummary) => void;
  onDeleted?: () => void;
  onCancel?: () => void;
}

/** The starting-point note to save: the one typed, or, with no starting point chosen, the stored one left as it was. */
function scopeStartNote(start: GoalInput["selfEstimate"], startNote: string, editing: Goal | undefined): string | null {
  if (start) return startNote.trim() || null;
  // Without a starting point the note isn't shown; keep a stored one rather than clear it unasked.
  if (start === (editing?.selfEstimate ?? null)) return editing?.selfEstimateNote ?? null;
  return null;
}

/** Everything the goal form holds: what it was given, what has been typed, and what follows from the two. */
export function useGoalForm({ first, weeklyHours, learnerId = "", learnerGrade = null, editing, roadmap = "none", extension = null, onRaised, onProposalChanged, onCreated, onDeleted, onCancel }: GoalFormProps) {
  // A new goal starts from the learner's draft, if they left one (GD1).
  const [restored] = useState(() => (editing ? null : readDraft(browserStorage(), learnerId)));
  const blank = blankDraft(weeklyHours);
  const opening = restored ?? blank;
  const [kind, setKind] = useState<GoalKind>(editing?.kind ?? opening.kind);
  const [statement, setStatement] = useState(editing?.statement ?? opening.statement);
  const statementRef = useRef<HTMLInputElement>(null);
  const [why, setWhy] = useState(editing?.why ?? opening.why);
  const [deadline, setDeadline] = useState(editing?.deadline ?? opening.deadline);
  const [hours, setHours] = useState(editing?.weeklyHours ?? opening.hours);
  const [start, setStart] = useState<GoalInput["selfEstimate"]>(editing?.selfEstimate ?? opening.start);
  const [startNote, setStartNote] = useState(editing?.selfEstimateNote ?? opening.startNote);
  const [target, setTarget] = useState<GoalInput["targetLevel"]>(editing?.targetLevel ?? opening.target);
  const [targetNote, setTargetNote] = useState(editing?.targetNote ?? opening.targetNote);
  const [chosenGrade, setGrade] = useState<Grade | "">(editing?.grade ?? opening.grade);
  // A new goal that names a grade ("a 7th grade math course for my 7th grader") is for that grade, until the menu says otherwise.
  const [gradeTouched, setGradeTouched] = useState(opening.gradeTouched);
  const namedGrade = editing || gradeTouched ? null : gradeInText(statement);
  const grade: Grade | "" = namedGrade ?? chosenGrade;
  const [mode, setMode] = useState<GoalInput["mode"]>(editing?.mode ?? opening.mode);
  const [noOutsideHelp, setNoOutsideHelp] = useState(editing?.integrity === "no_outside_help" || opening.noOutsideHelp);
  const [sourceText, setSourceText] = useState(opening.sourceText);
  /** The roles chosen for a CSV's columns (SC1), where they differ from the guess; null: the guess. */
  const [csvRoles, setCsvRoles] = useState<CsvRole[] | null>(null);
  /** "Use it as text instead": a CSV in the box is notes, not a course's rows. */
  const [csvOff, setCsvOff] = useState(false);
  /** The files chosen with a CSV (SC2c): those its rows name are kept for them once the goal is made. The draft keeps their names. */
  const [csvFiles, setChosenCsvFiles] = useState<File[]>(() => (restored ? keptCsvFiles(learnerId) : []));
  /** The restored draft had files chosen with its CSV, but the app was closed since: they have to be chosen again. */
  const [csvFilesLost, setCsvFilesLost] = useState<string[]>(() => (restored?.csvFiles?.length && !keptCsvFiles(learnerId).length ? restored.csvFiles : []));
  const setCsvFiles = (files: File[]) => {
    setChosenCsvFiles(files);
    setCsvFilesLost([]);
  };
  const csvFileNames = csvFiles.length ? csvFiles.map((f) => f.name) : csvFilesLost;
  const [busy, setBusy] = useState(false);
  /** A PDF chosen as the goal's document: kept with the goal once it exists, for planning (D133) and, read whole, for lessons (D97). */
  const [pdf, setPdf] = useState<ChosenPdf | null>(() => (restored ? keptPdf(learnerId) : null));
  /** The restored draft had a PDF, but the app was closed since: it has to be chosen again. */
  const [pdfLost, setPdfLost] = useState(() => !!restored?.hadPdf && !keptPdf(learnerId));
  /** The "draft from before" line is shown, until the form is cleared. */
  const [draftShown, setDraftShown] = useState(!!restored);
  const [reading, setReading] = useState<string | null>(null);
  /** The goal was made, but its document (or part of it) wasn't kept: said before going on to the goal. */
  const [docProblem, setDocProblem] = useState<{ goal: GoalSummary; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draft: GoalDraft = {
    kind, statement, why, deadline, hours, start, startNote, target, targetNote,
    // A PDF still to be chosen again after a restart stays in the draft, so its note shows on every visit until it is.
    grade: chosenGrade, gradeTouched, mode, noOutsideHelp, sourceText, hadPdf: pdf !== null || pdfLost,
    // So are the names of files still to be chosen again.
    ...(csvFileNames.length ? { csvFiles: csvFileNames } : {}),
  };
  const draftJson = JSON.stringify(draft);
  // Kept as it is typed, so leaving the page (or closing the app) finds it again. (The deps are the fields, as text.)
  useEffect(() => {
    if (editing) return;
    // Being created: the draft has done its job (it is cleared once the goal exists), so nothing typed now brings it back.
    // (Not a dependency: the draft is written when a field changes, never just because saving ended.)
    if (busy) return;
    keepPdf(learnerId, pdf);
    keepCsvFiles(learnerId, csvFiles);
    if (isBlank(draft, blank)) clearDraft(browserStorage(), learnerId);
    else writeDraft(browserStorage(), learnerId, draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftJson, pdf, csvFiles]);

  /** "Clear form": back to a blank form, and no draft. */
  function clearForm() {
    clearDraft(browserStorage(), learnerId);
    setKind(blank.kind);
    setStatement(blank.statement);
    setWhy(blank.why);
    setDeadline(blank.deadline);
    setHours(blank.hours);
    setStart(blank.start);
    setStartNote(blank.startNote);
    setTarget(blank.target);
    setTargetNote(blank.targetNote);
    setGrade(blank.grade);
    setGradeTouched(blank.gradeTouched);
    setMode(blank.mode);
    setNoOutsideHelp(blank.noOutsideHelp);
    setSourceText(blank.sourceText);
    setCsvRoles(null);
    setCsvOff(false);
    setCsvFiles([]);
    setPdf(null);
    setPdfLost(false);
    setDraftShown(false);
  }

  const pdfChoice = useChosenPdfChoice(pdf);
  /** The box holds a course's rows (SC1, D168): read by code, and the roadmap made from them. */
  // (Not beside a PDF: the box then holds the PDF's text, and the PDF is the document.)
  const csvTable = csvOff || pdf ? null : readCsvTable(sourceText);
  const roles = csvTable && csvRoles?.length === csvTable.header.length ? csvRoles : csvTable ? guessRoles(csvTable) : null;
  const csvCourse = csvTable && roles ? { table: csvTable, roles, read: readCourse(csvTable, roles) } : null;
  const dated = kind === "course" || kind === "exam";
  /** The document is material to learn from (its pages and figures are kept for lessons, D97), not a syllabus or an exam outline. */
  const wholePdf = !dated;
  // The goal, target and starting point are what the roadmap was planned from (DESIGN D44).
  const started = !!editing && roadmap === "started";
  const scope = {
    statement: statement.trim(),
    selfEstimate: start,
    selfEstimateNote: scopeStartNote(start, startNote, editing),
    targetLevel: target,
    targetNote: targetNote.trim() || null,
  };
  const rescoped =
    !!editing &&
    roadmap === "unstarted" &&
    (scope.statement !== editing.statement ||
      scope.selfEstimate !== (editing.selfEstimate ?? null) ||
      scope.selfEstimateNote !== (editing.selfEstimateNote ?? null) ||
      scope.targetLevel !== editing.targetLevel ||
      scope.targetNote !== (editing.targetNote ?? null));
  const today = new Date().toISOString().slice(0, 10);

  return {
    first, learnerId, learnerGrade, editing, extension, onRaised, onProposalChanged, onCreated, onDeleted, onCancel,
    kind, setKind, statement, setStatement, statementRef, why, setWhy, deadline, setDeadline, hours, setHours,
    start, setStart, startNote, setStartNote, target, setTarget, targetNote, setTargetNote,
    setGrade, setGradeTouched, namedGrade, grade, mode, setMode, noOutsideHelp, setNoOutsideHelp,
    sourceText, setSourceText, setCsvRoles, setCsvOff, csvCourse, csvFiles, setCsvFiles, csvFilesLost, busy, setBusy, pdf, setPdf, pdfChoice, reading, setReading, docProblem, setDocProblem,
    confirmDelete, setConfirmDelete, error, setError, pdfLost, setPdfLost, draftShown, clearForm,
    dated, wholePdf, started, scope, rescoped, today,
  };
}

export type GoalFormState = ReturnType<typeof useGoalForm>;
