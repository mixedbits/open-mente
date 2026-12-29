// The shapes of learner state: what the store takes and gives back.
import type { Extension } from "../planner/extend.ts";
import type { StoredPlan } from "../planner/planner.ts";
import type { timeFit } from "../planner/timefit.ts";
import type { ConceptStatus, MasteryEstimate } from "./mastery.ts";

export type GoalKind = "competence" | "course" | "exam" | "skill" | "maintenance";
export type SelfEstimate = "new" | "some" | "rusty" | "comfortable";
export type TargetLevel = "familiar" | "working" | "proficient" | "expert";

export interface Slot {
  weekday: number;
  start: string;
  minutes: number;
}

/** A class moved to a day of the learner's own (CAL3): the day, and a time and length when that day has no study time. */
export interface ChosenClassDay {
  conceptId: string;
  date: string;
  start: string | null;
  minutes: number | null;
}

/** SQL for the id of the learner the app is showing (D99): pages that look across goals look across that learner's. */
export const SHOWN_LEARNER = "(SELECT id FROM learners WHERE current = 1)";
/** SQL for the ids of the concepts of the learner the app is showing. */
export const SHOWN_CONCEPTS = `(SELECT c.id FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE g.learner_id = ${SHOWN_LEARNER})`;

/** A school grade, kindergarten to 12 (D100). Null: no grade (an adult, or not said). */
export const GRADES = ["K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] as const;
export type SchoolGrade = (typeof GRADES)[number];
/** Past school (D127): a college or graduate student, or an adult learning for work or for themselves. Chosen where a grade is. */
export const LEVELS = ["college", "graduate", "adult"] as const;
export type AdultLevel = (typeof LEVELS)[number];
/** What the Grade menus offer: a school grade, or a level past school. */
export const ALL_GRADES = [...GRADES, ...LEVELS] as const;
export type Grade = SchoolGrade | AdultLevel;

/** What a learner tells the app about themselves: who they are and when they can study. */
export interface Profile {
  name: string | null;
  language: string;
  timezone: string;
  slots: Slot[];
  grade?: Grade | null | undefined;
  /** What the person in charge wrote about this learner, for the planner and the writers. Left out when saving: kept as it is. */
  about?: string | null | undefined;
}

/** One of the people who learn with this app (D99): its owner, or a student they added. */
export interface Learner extends Profile {
  id: string;
  grade: Grade | null;
  about: string | null;
  /** The learner the app is showing. */
  current: boolean;
}

export interface GoalInput {
  kind: GoalKind;
  statement: string;
  why?: string | null | undefined;
  deadline?: string | null | undefined;
  weeklyHours: number;
  selfEstimate?: SelfEstimate | null | undefined;
  selfEstimateNote?: string | null | undefined;
  targetLevel: TargetLevel;
  targetNote?: string | null | undefined;
  mode: "relaxed" | "strict";
  integrity?: "feedback" | "no_outside_help" | undefined;
  language: string;
  /** Whose goal it is (D99). Left out: the learner being shown. */
  learnerId?: string | undefined;
  /** The grade this goal is taught at, when it isn't its learner's (D100). Null or left out: the learner's. */
  grade?: Grade | null | undefined;
}

/** Fields a learner can change after creating a goal. Kind is fixed: it changes what the goal means. */
/** (Nor whose it is: a goal doesn't change hands.) */
export type GoalPatch = Partial<Omit<GoalInput, "kind" | "language" | "learnerId">>;

export interface Goal extends Required<Omit<GoalInput, "integrity" | "grade">> {
  /** The goal's own grade, if it has one (D100). */
  grade?: Grade | null;
  /** The grade it is taught at: its own, else its learner's; null when neither has one. Read by everything that writes for the learner. */
  audienceGrade?: Grade | null;
  /** What was written about its learner (their profile's "About"), for the planner and the writers of lessons and problems. */
  learnerAbout?: string | null;
  id: string;
  slug: string;
  integrity: "feedback" | "no_outside_help";
  status: "active" | "paused" | "done" | "maintenance";
  createdAt: string;
  updatedAt: string;
  /** A research space (RS1): the goal owns its material, and its path is planned from it. */
  space?: boolean;
  /** How deeply the learner chose to understand a space's material. */
  depth?: "gist" | "conversational" | "working" | "expert" | null;
  /** A sub-goal (H2): the goal and the concept of it that this goal expands. */
  parentGoalId?: string | null;
  folderId?: string;
  /** The research folder this space is filed in (only research spaces have one). */
  researchFolderId?: string;
  parentConceptId?: string | null;
  /** What the learner said this topic should cover, when they broke it down. */
  context?: string | null;
}

/** Sub-goals nest this deep below a top goal (D57). */
export const MAX_SUBGOAL_DEPTH = 3;

export interface ConceptInput {
  title: string;
  pack: string;
  masteryCriteria: string;
  kind?: "knowledge" | "skill";
  estHours?: number | null;
}

export interface ConceptView {
  id: string;
  title: string;
  kind: "knowledge" | "skill";
  pack: string;
  masteryCriteria: string;
  estHours: number | null;
  /** How long its lessons are, when the learner chose (LL1); null: by its study hours (`autoLength`). */
  lessonLength: "short" | "standard" | "long" | null;
  autoLength: "short" | "standard" | "long";
  prereqs: string[];
  mastery: MasteryEstimate;
  /** Lessons finished on this concept. */
  lessons: number;
  status: ConceptStatus;
  openMisconceptions: string[];
  /** Placed out by the starting-point check (M6). */
  placed: boolean;
  /** Strict mode: locked until this earlier milestone's checkpoint is passed (M6). */
  gatedBy: string | null;
  /** A whole subject in itself (H3): not taught in this goal's sessions; it gets its own roadmap when reached. */
  big: boolean;
  /** The learner chose to study a big topic as one concept: lessons don't suggest breaking it down again. */
  oneConcept?: boolean;
  /** Broken down into its own roadmap (H2): studied there, and mastered when that roadmap is. */
  subgoal?: { slug: string; statement: string; planned: boolean; mastered: number; total: number; /** A goal of its own that covers this topic (D96), not a sub-goal made for it. */ shared?: boolean } | null;
  /**
   * The same concept as one in another goal (D93): studied there, not here. Its mastery, lessons
   * and status here are that concept's.
   */
  sameAs?: { conceptId: string; title: string; goalSlug: string; goalStatement: string } | null;
  /** Beyond the goal's target since it was lowered (G2b): kept and studiable, but not required. */
  optional: boolean;
}

export interface CardView {
  id: string;
  conceptId: string;
  front: string;
  back: string;
  due: string;
  reps: number;
  lapses: number;
}

export interface SourceView {
  id: number;
  kind: "syllabus" | "exam_spec" | "notes";
  title: string;
  text: string;
  createdAt: string;
}

/** Additions proposed for a higher target (G2), waiting for the learner's review. */
export interface ExtensionView {
  id: number;
  status: "draft" | "approved" | "discarded";
  targetLevel: TargetLevel;
  targetNote: string | null;
  extension: Extension;
  model: string;
  /** Hours the additions add, and the roadmap's time fit with them. */
  addedHours: number;
  timeFit: ReturnType<typeof timeFit>;
  createdAt: string;
}

export interface PlanView {
  id: number;
  status: "draft" | "approved" | "discarded";
  plan: StoredPlan;
  createdAt: string;
  approvedAt: string | null;
}

export interface MilestoneView {
  id: string;
  title: string;
  checkpoint: string;
  conceptIds: string[];
  /** Its checkpoint's concepts, where an exam row has it cover more (SC3). */
  covers?: string[];
  /** Checkpoint passed, or every concept placed out (M6). */
  passedAt: string | null;
}

export interface ItemRow {
  id: string;
  conceptId: string;
  pack: string;
  type: string;
  body: unknown;
  difficulty: number;
  model: string | null;
  createdAt: string;
  attempts: AttemptRow[];
  /** Made for an assessment (M6). */
  assessmentId: string | null;
  /** The record of the batch of practice problems it was made in (PX2); null when none was kept. */
  recordId: number | null;
  /** That assessment is still open: exam rules apply (no feedback or solution yet; one answer in a standing exam, the latest in a check). */
  examOpen: boolean;
  /** That assessment is a standing exam not yet scored: its math answers keep the answer line, checked by code. */
  standingExam: boolean;
}

export interface AttemptRow {
  id: number;
  kind: "answer" | "reveal";
  response: string | null;
  /** The steps written above the answer, in math and science (PW1): kept, not graded. */
  working: string | null;
  score: number;
  correct: boolean;
  feedback: string | null;
  /** Model that graded it (model-graded answers only). */
  model: string | null;
  ts: string;
  /** A second opinion, if the learner asked for one. Its score is already the attempt's score. */
  appeal: { reason: string | null; originalScore: number; feedback: string; model: string | null; ts: string } | null;
}

export type SessionStatus = "preparing" | "ready" | "active" | "done" | "discarded" | "failed";

export type QueueState = "waiting" | "building" | "ready" | "failed";

/** A lesson in the queue, with what the queue page shows of it (QU1). */
export interface QueueRow {
  id: string;
  /**
   * A lesson to build, the practice problems of the lesson under way in `sessionId` (PQ1), or the goal's roadmap
   * (QP1: it is about no concept, and `context` is what the learner asked to change), or a check: a milestone's
   * checkpoint (CQ1: about no concept either; `context` is the milestone's id), or the starting-point check (PQ2:
   * `context` is null), or a worksheet (WQ1: about no concept either; `context` is what was asked for, as JSON),
   * or the lesson in `sessionId` written the other way (FX6: `context` is the way, guided or written).
   */
  kind: "lesson" | "practice" | "plan" | "checkpoint" | "worksheet" | "rewrite";
  goalId: string;
  goalSlug: string;
  goalStatement: string;
  learnerId: string;
  learnerName: string | null;
  /** Null for a roadmap. */
  conceptId: string | null;
  conceptTitle: string | null;
  context: string | null;
  position: number;
  state: QueueState;
  stage: string | null;
  message: string | null;
  sessionId: string | null;
  createdAt: string;
  /** When the build under way, or the last one, started (QD1); null while it waits its turn. */
  startedAt: string | null;
  /** When that build ended, ready or failed (QD1); null until then. */
  endedAt: string | null;
  /** A lesson built again (QL1), in place of the lesson there is on its concept: that one goes when this is opened. */
  rebuild: boolean;
  /** A checkpoint's milestone (CQ1), by its title; null for the starting-point check, and for anything else. */
  milestoneTitle: string | null;
  /** The checkpoint a ready checkpoint item made (CQ1); null until then, and for anything else. */
  assessmentId: string | null;
  /** The worksheet a ready worksheet item made (WQ1); null until then, and for anything else. */
  worksheetId: string | null;
  /** A lesson or a roadmap built again with a chosen prompt (PX3): "same" as last time, or "edited"; null when built fresh. */
  promptHow: "same" | "edited" | null;
  /** The worksheet or check a **Make it again** or **Make a different one** item makes again (PX4); null for anything else. */
  againOf: string | null;
  /** Added by the build-ahead planner (BA1): not the learner's, built after their lessons and not held to their five. */
  auto: boolean;
  /** How many builds of this item have started (BA1 retry limit for planner items). */
  attempts: number;
  /** A planner lesson built again once after what it builds on changed (BA1). */
  aheadRebuilt: boolean;
  /** A planner lesson the learner explicitly asked for with Prepare my week (BA2): built whatever the window/budget. */
  explicit: boolean;
}

export interface SessionRow {
  id: string;
  goalId: string;
  status: SessionStatus;
  inputsHash: string;
  blueprint: unknown;
  assets: unknown;
  progress: Record<string, unknown>;
  error: string | null;
  summary: unknown;
  createdAt: string;
  preparedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface JournalEntry {
  ts: string;
  kind: string;
  text: string;
}

/** What a worksheet's printed header says besides its title (WH1). */
export interface WorksheetHeader {
  /** A line under the title, of what to do: "Show your work. No calculators." */
  instructions: string | null;
  /** Who it is from: a teacher, a class ("Ms. Rivera · Period 3"). */
  byline: string | null;
  /** The blanks to fill in, in order (at most four). */
  fields: string[];
  /** The "Written for grade 4 (ages 9–10)" note, where the goal has a grade. */
  showGrade: boolean;
}

/** A worksheet's header until it is changed: a name and a date to fill in, and the grade note. */
export const DEFAULT_WORKSHEET_HEADER: WorksheetHeader = { instructions: null, byline: null, fields: ["Name", "Date"], showGrade: true };
/** The most blanks a header has, and how long each part may be. */
export const HEADER_FIELDS_MAX = 4;
export const HEADER_FIELD_CHARS = 24;
export const HEADER_LINE_CHARS = 200;

/** A worksheet (D103): a named, ordered set of practice items of one goal. */
export interface WorksheetRow {
  id: string;
  goalId: string;
  /** Short, printed on the sheet. */
  code: string;
  title: string;
  /** What its header says besides the title (WH1). */
  header: WorksheetHeader;
  /** How many problems were asked for. */
  asked: number | null;
  createdAt: string;
  itemIds: string[];
}

/** URL- and filesystem-safe slug from a goal statement. */
export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "goal";
}
