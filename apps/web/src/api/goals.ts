import { ApiError, call, send, sendAs } from "./http.ts";
import { withKey } from "./token.ts";
import type { Grade } from "./learners.ts";
import type { ExtensionView, PlanView } from "./plan.ts";
import type { Estimate, PlanFrom } from "./usage.ts";

export type GoalKind = "competence" | "course" | "exam" | "skill" | "maintenance";

export interface GoalInput {
  kind: GoalKind;
  statement: string;
  why?: string | null;
  deadline?: string | null;
  weeklyHours: number;
  selfEstimate?: "new" | "some" | "rusty" | "comfortable" | null;
  selfEstimateNote?: string | null;
  targetLevel: "familiar" | "working" | "proficient" | "expert";
  targetNote?: string | null;
  mode: "relaxed" | "strict";
  integrity?: "feedback" | "no_outside_help";
  sourceText?: string | null;
  /** The grade this goal is taught at, when it isn't the learner's (D100). Null: the learner's. */
  grade?: Grade | null;
}

export interface Goal extends Required<Omit<GoalInput, "grade">> {
  grade?: Grade | null;
  /** The grade it is taught at: its own, else its learner's. */
  audienceGrade?: Grade | null;
  id: string;
  slug: string;
  /** A topic's own goal (H2): the concept of the goal above that it expands. */
  parentConceptId?: string | null;
  folderId?: string;
  /** The research folder this space is filed in. */
  researchFolderId?: string;
  /** A research space (RS1): the goal owns its material, and its path is planned from it. */
  space?: boolean;
  /** How deeply you chose to understand a space's material. */
  depth?: "gist" | "conversational" | "working" | "expert" | null;
  language: string;
  status: string;
  createdAt: string;
}

/** What is left to a concept's next level, by the rules of D126 and what has been done (GI2). */
export type NextStep =
  | { to: "proficient"; estimate: number; enoughEvidence: boolean; /** A lesson's check begun and not finished, in a lesson still open; `passable`: 80% on it can still be reached. */ openCheck: { answered: number; total: number; passable: boolean } | null }
  | { to: "mastered"; since: string; practised: boolean; /** The day (local midnight) from which later recall counts. */ recallFrom: string; laterAnswers: number; laterAverage: number | null; /** The score now: Mastered also needs it at 80% (D164); absent from a card made before. */ estimate?: number | null }
  | { to: null; since: string };

/** How long a concept's lessons are (LL1). */
export type LessonLength = "short" | "standard" | "long";

export interface ConceptView {
  id: string;
  title: string;
  /** What the learner can do once it is mastered (math in $...$). */
  masteryCriteria: string;
  /** How long its lessons are (LL1): as the learner chose, else (null) by its study hours, `autoLength`. */
  lessonLength?: LessonLength | null;
  autoLength?: LessonLength;
  pack?: string;
  /** Ids of concepts that must be proficient (or mastered) first. */
  prereqs: string[];
  /** Its pack has verified practice (math, science, programming, …). */
  practice?: boolean;
  /** Its practice can be on a worksheet: not a plugin's, answered on a figure. */
  onPaper?: boolean;
  /** Placed out by the starting-point check. */
  placed?: boolean;
  /** Strict mode: waiting for this earlier milestone's checkpoint. */
  gatedBy?: string | null;
  /** Beyond the goal's target since it was lowered: kept and studiable, not required (G2b). */
  optional?: boolean;
  /** A whole subject in itself (H3): not taught in this goal's sessions until it has its own roadmap. */
  big?: boolean;
  /** Broken down into its own roadmap (H2): studied there, proficient when that roadmap is done (`mastered` counts its concepts proficient or mastered). */
  subgoal?: { slug: string; statement: string; planned: boolean; mastered: number; total: number; /** A goal of its own that covers this topic (D96), not a sub-goal made for it. */ shared?: boolean } | null;
  /** The same concept as one in another goal (D93): studied there; its status, score and lessons here are that concept's. */
  sameAs?: { conceptId: string; title: string; goalSlug: string; goalStatement: string } | null;
  /** Proficient: it passed its check. Mastered: practiced, and held up on a later day (D126). In progress: Familiar. */
  status: "mastered" | "proficient" | "in_progress" | "ready" | "locked";
  mastery: { estimate: number | null; confidence: number; evidenceCount: number };
  /** Lessons finished on this concept. */
  lessons: number;
  /** What is left to its next level (GI2); null or absent with no work on it. */
  nextStep?: NextStep | null;
  /** Its mix-ups still open (misconceptions its answers showed and later work hasn't cleared). */
  openMisconceptions?: string[];
  /** Slips in the steps in its latest lessons, apart from its mix-ups (GI4). */
  slips?: string[];
}

/** Proficient or Mastered: what unlocks what comes after a concept, and counts toward a goal's progress (D126). */
export const atLeastProficient = (status: ConceptView["status"]): boolean => status === "proficient" || status === "mastered";

export interface GoalSummary {
  goal: Goal;
  /** A class the learner chose for today (CAL3): offered first, in place of the roadmap's next one. */
  chosenToday?: { conceptId: string; title: string } | null;
  concepts: ConceptView[];
  dueCards: number;
  totalCards: number;
  workspace: string;
  workspaceDisplay: string;
  milestones: MilestoneView[];
  plan: PlanView | null;
  /** The roadmap is approved but nothing has been studied, so it can still be rebuilt. */
  canRebuild: boolean;
  /** A sub-goal's place (H2): the goals above it, top goal first. */
  ancestors?: { slug: string; statement: string }[];
  /** The course document the goal was built with (D97). */
  document?: DocumentInfo | null;
  /** The topics, in other goals, that this goal covers (D96). */
  covers?: { goalSlug: string; goalStatement: string; conceptTitle: string }[];
  /** For a topic's own goal with no roadmap yet: goals the learner already has that could cover the topic instead, those that fit first. */
  fits?: CoverCandidate[];
  /** The tutor was asked which of them fit: by which model, and when. */
  fitsJudged?: { model: string; createdAt: string } | null;
  /** Additions proposed for a higher target, waiting for review (G2). */
  extension?: ExtensionView | null;
  /** Study times missed in the last two weeks (strict goals get a nudge). */
  missed?: { missed: number; scheduled: number; nudge: boolean };
  sources: { id: number; kind: "syllabus" | "exam_spec" | "notes"; title: string; chars: number }[];
}

export interface MilestoneView {
  id: string;
  title: string;
  checkpoint: string;
  conceptIds: string[];
  /** Checkpoint passed, or every concept placed out. */
  passedAt?: string | null;
}

/** The learner's goals, sub-goals with their parent's slug, and each one's progress (the share of its required concepts at least proficient). */
export const listGoals = () => call<{ goals: (Goal & { parentSlug?: string | null; progress: number })[] }>("/api/goals").then((r) => r.goals);
/** Whether a concept is a big topic (H3); off, it's studied in ordinary sessions. */
export const setConceptSize = (conceptId: string, big: boolean) => send<GoalSummary>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/size`, { big });
/** Break a concept down into its own roadmap (a sub-goal); its roadmap is planned on its page. */
export const createSubgoal = (conceptId: string, context: string | null) =>
  send<GoalSummary>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/subgoal`, { context });

/** What a concept could be the same as, in the learner's other goals (D93). */
export interface SameAsCandidates {
  goal: { slug: string; statement: string };
  concepts: { id: string; title: string; status: ConceptView["status"]; estimate: number | null }[];
}
export const sameAsCandidates = (conceptId: string) => call<{ candidates: SameAsCandidates[] }>(`/api/concepts/${encodeURIComponent(conceptId)}/same-as`).then((r) => r.candidates);
/** This concept is the same as that one of another goal: it is studied there from now on, and what was done on it here goes with it. */
export const setLessonLength = (conceptId: string, length: LessonLength | null) =>
  send<{ lessonLength: LessonLength | null; autoLength: LessonLength }>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/lesson-length`, { length });
export const linkSameAs = (conceptId: string, otherId: string) => send<GoalSummary>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/same-as`, { conceptId: otherId });
/** Study it in this goal after all. */
/** A goal that could cover a topic (D96). `fit`: what is in it looks like the same subject. */
export interface CoverCandidate {
  slug: string;
  statement: string;
  mastered: number;
  total: number;
  fit: boolean;
  /** Its concepts that share words with the topic: why it is offered. */
  matches: string[];
  /** What the tutor said of it, when asked: whether it fits the topic, and why. (`fit` then says the same.) */
  tutor?: { fit: "yes" | "partly" | "no"; why: string } | null;
}
/** What asking the tutor which goals fit a topic costs, and who would answer; null without a model. */
export const topicFitCheck = (conceptId: string) =>
  call<{ check: { estimate: Estimate | null; model: string } | null }>(`/api/concepts/${encodeURIComponent(conceptId)}/covered-by`).then((r) => r.check);
/** Ask the tutor which of your goals fit a topic: it reads their names, then the content of those that could match. */
export const checkTopicFit = (conceptId: string) => send<{ candidates: CoverCandidate[] }>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/covered-by/check`, {});
/** Use a goal the learner already has for a topic, instead of a roadmap made for it. Answers with the goal the topic is in. No model is called. */
export const coverTopic = (conceptId: string, goal: string) => send<GoalSummary>("POST", `/api/concepts/${encodeURIComponent(conceptId)}/covered-by`, { goal });
/** The topic is this roadmap's own again. */
export const uncoverTopic = (conceptId: string) => sendAs<GoalSummary>("DELETE", `/api/concepts/${encodeURIComponent(conceptId)}/covered-by`, {});
export const unlinkSameAs = (conceptId: string) => sendAs<GoalSummary>("DELETE", `/api/concepts/${encodeURIComponent(conceptId)}/same-as`, {});
export const createGoal = (g: GoalInput & { folderId?: string }) => sendAs<GoalSummary>("POST", "/api/goals", g);
// A goal's course document (D97): a PDF read in the browser, kept as text page by page and as its figures. No model is called.
export interface DocumentInfo {
  title: string;
  pages: number;
  chars: number;
  figures: number;
}
/** A figure of the course document placed in a lesson's section. */
export interface LessonFigure {
  id: string;
  caption: string;
  page: number;
  /** The course reading it is from (SC2b), when not the goal's own document. */
  from?: string;
}
export const figureImage = (id: string) => withKey(`/api/figures/${encodeURIComponent(id)}/image`);
export const saveDocument = (slug: string, title: string, pages: string[]) => send<{ document: DocumentInfo }>("POST", `/api/goals/${encodeURIComponent(slug)}/document`, { title, pages });
/** Keep the PDF itself with the goal, on this computer, for planning its roadmap (D133). */
export const savePdf = (slug: string, pdf: { name: string; pages: number; encrypted: boolean; corrected: boolean; send: PlanFrom | null; sendTo: string | null; data: string }) =>
  send<{ pdf: unknown }>("POST", `/api/goals/${encodeURIComponent(slug)}/pdf`, pdf);
export const choosePlanFrom = (slug: string, from: PlanFrom, sendTo: string) => sendAs<{ pdf: unknown }>("PATCH", `/api/goals/${encodeURIComponent(slug)}/pdf`, { send: from, sendTo });
export const addFigure = (slug: string, figure: { page: number; caption: string; width: number; height: number; contentType: string; data: string }) =>
  send<{ figure: { id: string } }>("POST", `/api/goals/${encodeURIComponent(slug)}/figures`, figure);
export const getGoal = (idOrSlug: string) => call<GoalSummary>(`/api/goals/${encodeURIComponent(idOrSlug)}`);
export const revealGoal = (slug: string) => send<{ ok: true }>("POST", `/api/goals/${encodeURIComponent(slug)}/reveal`, {});

export const setSource = (slug: string, kind: "syllabus" | "exam_spec", text: string) =>
  send<{ source: unknown }>("PUT", `/api/goals/${encodeURIComponent(slug)}/sources`, { kind, text });

/** `rebuild`: changing the goal, target or starting point of an unstarted roadmap reopens it as a draft. */
export const updateGoal = (slug: string, patch: Partial<Omit<GoalInput, "kind" | "sourceText">> & { rebuild?: boolean }) =>
  fetch(`/api/goals/${encodeURIComponent(slug)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) }).then(
    async (res) => {
      const data = (await res.json().catch(() => ({}))) as GoalSummary & { message?: string };
      if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
      return data;
    },
  );

export const deleteGoal = (slug: string) =>
  fetch(`/api/goals/${encodeURIComponent(slug)}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" }).then(async (res) => {
    const data = (await res.json().catch(() => ({}))) as { trashedTo?: string | null; message?: string };
    if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
    return data;
  });

export interface GoalFolder { id: string; name: string }
export const listGoalFolders = () => call<{ folders: GoalFolder[] }>("/api/goal-folders").then(r => r.folders);
export const createGoalFolder = (name: string) => sendAs<{ folder: GoalFolder }>("POST", "/api/goal-folders", { name }).then(r => r.folder);
export const renameGoalFolder = (id: string, name: string) => sendAs<{ folder: GoalFolder }>("PATCH", `/api/goal-folders/${encodeURIComponent(id)}`, { name }).then(r => r.folder);
export const deleteGoalFolder = (id: string) => sendAs<{ ok: true }>("DELETE", `/api/goal-folders/${encodeURIComponent(id)}`, {});
export const moveGoal = (id: string, folderId: string | null) => sendAs<{ ok: true }>("PUT", `/api/goals/${encodeURIComponent(id)}/folder`, { folderId });
export interface ResearchFolder { id: string; name: string }
export const listResearchFolders = () => call<{ folders: ResearchFolder[] }>("/api/research-folders").then(r => r.folders);
export const createResearchFolder = (name: string) => sendAs<{ folder: ResearchFolder }>("POST", "/api/research-folders", { name }).then(r => r.folder);
export const renameResearchFolder = (id: string, name: string) => sendAs<{ folder: ResearchFolder }>("PATCH", `/api/research-folders/${encodeURIComponent(id)}`, { name }).then(r => r.folder);
export const deleteResearchFolder = (id: string) => sendAs<{ ok: true }>("DELETE", `/api/research-folders/${encodeURIComponent(id)}`, {});
export const moveResearchSpace = (id: string, folderId: string | null) => sendAs<{ ok: true }>("PUT", `/api/goals/${encodeURIComponent(id)}/research-folder`, { folderId });
