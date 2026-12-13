import { useState } from "react";
import type { ExtensionView, Goal, GoalInput, GoalKind, GoalSummary, SchoolGrade } from "../api.ts";
import { gradeInText } from "../gradeInText.ts";

export interface GoalFormProps {
  first: boolean;
  weeklyHours: number;
  /** The grade of the learner the goal is for, if they have one: what "the learner's grade" means in the grade menu. */
  learnerGrade?: SchoolGrade | null;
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
export function useGoalForm({ first, weeklyHours, learnerGrade = null, editing, roadmap = "none", extension = null, onRaised, onProposalChanged, onCreated, onDeleted, onCancel }: GoalFormProps) {
  const [kind, setKind] = useState<GoalKind>(editing?.kind ?? "competence");
  const [statement, setStatement] = useState(editing?.statement ?? "");
  const [why, setWhy] = useState(editing?.why ?? "");
  const [deadline, setDeadline] = useState(editing?.deadline ?? "");
  const [hours, setHours] = useState(editing?.weeklyHours ?? (Math.max(0.5, Math.round(weeklyHours * 2) / 2) || 3));
  const [start, setStart] = useState<GoalInput["selfEstimate"]>(editing?.selfEstimate ?? null);
  const [startNote, setStartNote] = useState(editing?.selfEstimateNote ?? "");
  const [target, setTarget] = useState<GoalInput["targetLevel"]>(editing?.targetLevel ?? "working");
  const [targetNote, setTargetNote] = useState(editing?.targetNote ?? "");
  const [chosenGrade, setGrade] = useState<SchoolGrade | "">(editing?.grade ?? "");
  // A new goal that names a grade ("a 7th grade math course for my 7th grader") is for that grade, until the menu says otherwise.
  const [gradeTouched, setGradeTouched] = useState(false);
  const namedGrade = editing || gradeTouched ? null : gradeInText(statement);
  const grade: SchoolGrade | "" = namedGrade ?? chosenGrade;
  const [mode, setMode] = useState<GoalInput["mode"]>(editing?.mode ?? "relaxed");
  const [noOutsideHelp, setNoOutsideHelp] = useState(editing?.integrity === "no_outside_help");
  const [sourceText, setSourceText] = useState("");
  const [busy, setBusy] = useState(false);
  /** A PDF chosen as the goal's document: read whole (every page, and its figures) once the goal exists (D97). */
  const [pdf, setPdf] = useState<File | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  /** The goal was made, but its document (or part of it) wasn't kept: said before going on to the goal. */
  const [docProblem, setDocProblem] = useState<{ goal: GoalSummary; message: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dated = kind === "course" || kind === "exam";
  /** The document is material to learn from (kept whole, with its figures, D97), not a syllabus or an exam outline. */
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
    first, learnerGrade, editing, extension, onRaised, onProposalChanged, onCreated, onDeleted, onCancel,
    kind, setKind, statement, setStatement, why, setWhy, deadline, setDeadline, hours, setHours,
    start, setStart, startNote, setStartNote, target, setTarget, targetNote, setTargetNote,
    setGrade, setGradeTouched, namedGrade, grade, mode, setMode, noOutsideHelp, setNoOutsideHelp,
    sourceText, setSourceText, busy, setBusy, pdf, setPdf, reading, setReading, docProblem, setDocProblem,
    confirmDelete, setConfirmDelete, error, setError,
    dated, wholePdf, started, scope, rescoped, today,
  };
}

export type GoalFormState = ReturnType<typeof useGoalForm>;
