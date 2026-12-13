import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import type * as api from "../api.ts";
import type { BudgetStatus, Goal, GoalSummary, Profile, SetupState } from "../api.ts";
import type { AssessmentStart } from "../Assessment.tsx";
import type { Job } from "../jobs.tsx";
import type { StandingExamStart } from "../StandingExam.tsx";
import type { LessonQueueState } from "./useLessonQueue.ts";
import type { View } from "./views.ts";

/** What the gateway holds for the learner shown, and the page the app is on. */
export function useLoadedState() {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [learners, setLearners] = useState<api.LearnerRef[]>([]);
  const [goals, setGoals] = useState<(Goal & { parentSlug?: string | null })[]>([]);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [goal, setGoal] = useState<GoalSummary | null>(null);
  const [view, setView] = useState<View>("loading");
  // The latest goal and view, for work that finishes later (a background job).
  const goalRef = useRef<GoalSummary | null>(null);
  const viewRef = useRef<View>("loading");
  goalRef.current = goal;
  viewRef.current = view;
  const [loadError, setLoadError] = useState(false);
  return { setup, setSetup, profile, setProfile, learners, setLearners, goals, setGoals, progress, setProgress, goal, setGoal, view, setView, goalRef, viewRef, loadError, setLoadError };
}

/** What the page shown is about: the concept practised, the worksheet, the document read, the lesson studied. */
export function useOpenPageState() {
  const [practiceConcept, setPracticeConcept] = useState<string | null>(null);
  const [worksheetId, setWorksheetId] = useState<string | null>(null);
  // The resource open in the reader (RD1).
  const [reading, setReading] = useState<number | null>(null);
  // A passage to show in the reader (a note's), and where Back returns to.
  const [readingAt, setReadingAt] = useState<{ passage: string | null; from: View }>({ passage: null, from: "goal" });
  // A concept the learner chose to study (a session about it), or null for the roadmap's next one.
  const [studyConcept, setStudyConcept] = useState<{ id: string; title: string } | null>(null);
  // What the learner asked the next session to focus on (typed on the goal page).
  const [sessionContext, setSessionContext] = useState<string | null>(null);
  /** A finished lesson being read again (LS1), and the page to go back to. */
  const [pastLesson, setPastLesson] = useState<{ id: string; back: "goal" | "notebooks" } | null>(null);
  /** A note to show in the lesson it was made in, once that lesson is open (NB6b). */
  const [showNote, setShowNote] = useState<{ noteId: number; sessionId: string; seq: number } | null>(null);
  return { practiceConcept, setPracticeConcept, worksheetId, setWorksheetId, reading, setReading, readingAt, setReadingAt, studyConcept, setStudyConcept, sessionContext, setSessionContext, pastLesson, setPastLesson, showNote, setShowNote };
}

/** One background job at a time (D59): preparing a session or building a roadmap, shown in a toast that follows you. */
export function useJobState() {
  const [job, setJob] = useState<Job | null>(null);
  const jobRef = useRef<Job | null>(null);
  jobRef.current = job;
  const jobRun = useRef(0);
  const resumed = useRef(false);
  // How to open what a finished job made, and how to run it again.
  const jobActions = useRef<{ open: () => void; retry: () => void; cancel: () => void }>({ open: () => {}, retry: () => {}, cancel: () => {} });
  return { job, setJob, jobRef, jobRun, resumed, jobActions };
}

/** Pages with their own state in the app: the budget, and the assessment or standing exam being taken. */
interface OtherState {
  budget: BudgetStatus | null;
  setBudget: Dispatch<SetStateAction<BudgetStatus | null>>;
  assessment: AssessmentStart | null;
  setAssessment: Dispatch<SetStateAction<AssessmentStart | null>>;
  standingExam: StandingExamStart | null;
  setStandingExam: Dispatch<SetStateAction<StandingExamStart | null>>;
}

/** Everything the app keeps, as one render sees it: what the actions change and the pages show. */
export type AppState = ReturnType<typeof useLoadedState> & ReturnType<typeof useOpenPageState> & ReturnType<typeof useJobState> & LessonQueueState & OtherState;

export function weeklyHours(app: AppState): number {
  return (app.profile?.slots ?? []).reduce((s, x) => s + x.minutes, 0) / 60;
}

// (A learner added later has no goal yet, and still gets the whole app: the way back to the others is in its sidebar.)
export function onboarded(app: AppState): boolean {
  return !!app.setup?.configured && !!app.profile && (app.goals.length > 0 || app.learners.length > 1);
}
