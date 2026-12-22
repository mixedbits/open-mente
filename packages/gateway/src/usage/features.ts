import type { Db } from "../state/db.ts";
import { DRAW_THINKING_TOKENS, FIGURE_HELP_TOKENS, FIGURE_OUTPUT_TOKENS, FIGURE_RULE_TOKENS, SUBJECT_GUIDANCE_TOKENS } from "../draw/figure-rule.ts";
import { LOOK_MAY_ADD_INPUT, LOOK_MAY_ADD_OUTPUT, LOOKS_PER_FIGURE } from "../draw/figure-look.ts";
import { CHANGE_TOKENS, LESSON_FIGURES_TEXT_TOKENS, LESSON_TEXT_TOKENS } from "../session/lesson-change.ts";
import { estimateCalls, type Estimate, type EstimateContext, type Part } from "./estimate.ts";
import { usageTotals, type UsageTotals } from "./ledger.ts";
import type { Feature, Purpose } from "./scope.ts";

/**
 * What the standing and connected-learning features have cost, and what their next action would
 * (U2). Every model call they make is tagged with its feature (usage/scope.ts), so these are sums
 * over the ledger; the estimates use the same per-job token profiles as sessions and plans.
 */

/** The lesson tutor sends its subject's drawing guidance with a drawing turn and each of its up to 4 looks; counted with the turn. */
const LESSON_SUBJECT_GUIDANCE_TOKENS = SUBJECT_GUIDANCE_TOKENS * 5;

export const STANDING_FEATURES = ["fields", "standing_exam", "original_work", "connections", "transcript"] as const satisfies readonly Feature[];
export const LIBRARY_FEATURES = ["library", "vetting", "source_check"] as const satisfies readonly Feature[];

export interface FeatureUsage {
  total: UsageTotals;
  /** Only features that have made calls. */
  byFeature: Partial<Record<Feature, UsageTotals>>;
}

export function featureUsage(db: Db, features: readonly Feature[], goalId?: string): FeatureUsage {
  const byFeature: Partial<Record<Feature, UsageTotals>> = {};
  for (const f of features) {
    const t = usageTotals(db, { features: [f], ...(goalId ? { goalId } : {}) });
    if (t.calls > 0) byFeature[f] = t;
  }
  return { total: usageTotals(db, { features, ...(goalId ? { goalId } : {}) }), byFeature };
}

/** A standing exam: one or two calls to write each question; each answer graded, then a second opinion. */
export const estimateExam = (ctx: EstimateContext, questions: number): Promise<Estimate> =>
  estimateCalls(ctx, [
    { purpose: "practice", calls: [questions, questions * 2] },
    { purpose: "grade", calls: [0, questions * 2] },
  ]);

/** Original work: the problem, then two readings of the submission. */
export const estimateOriginalWork = (ctx: EstimateContext): Promise<Estimate> =>
  estimateCalls(ctx, [
    { purpose: "practice", calls: [1, 2] },
    { purpose: "grade", calls: [2, 2] },
  ]);

/** A connection question: up to three tries to find a pair with a real connection, the grade, maybe a second opinion. */
export const estimateConnection = (ctx: EstimateContext): Promise<Estimate> =>
  estimateCalls(ctx, [
    { purpose: "practice", calls: [1, 3] },
    { purpose: "grade", calls: [1, 2] },
  ]);

/** Setting up subjects: one call per goal to place its concepts, one per new subfield for its syllabus, one or more to match. */
export const estimateSetUp = (ctx: EstimateContext, jobs: number): Promise<Estimate> => estimateCalls(ctx, [{ purpose: "standing", calls: [jobs, jobs * 2 + 1] }]);

export const estimateSuggestSources = (ctx: EstimateContext): Promise<Estimate> => estimateCalls(ctx, [{ purpose: "sources", calls: [1, 2] }]);

/** Assessing a source: the grade, maybe a second opinion. */
export const estimateVetting = (ctx: EstimateContext): Promise<Estimate> => estimateCalls(ctx, [{ purpose: "grade", calls: [1, 2] }]);

/** "5 more problems": up to three rounds of writing (some problems fail the checker and are written again). */
export const estimatePractice = (ctx: EstimateContext): Promise<Estimate> => estimateCalls(ctx, [{ purpose: "practice", calls: [1, 3] }]);
/** A worksheet (D103): its problems are written a few at a time, each time as a practice set is (one to three calls), and multiple choice has its key checked after each call at most. `writes`: how many times a writer is asked. */
export const estimateWorksheet = (ctx: EstimateContext, writes: number): Promise<Estimate> =>
  estimateCalls(ctx, [
    { purpose: "practice", calls: [writes, writes * 3] },
    { purpose: "answer_check", calls: [0, writes * 3] },
  ]);

/**
 * A starting-point check or checkpoint: one or two rounds of writing questions per concept tested, and
 * up to two answers per concept graded by the grader model (packs with open answers; math is graded by code).
 */
export const estimateAssessment = (ctx: EstimateContext, concepts: number): Promise<Estimate> =>
  estimateCalls(ctx, [
    { purpose: "practice", calls: [concepts, concepts * 2] },
    { purpose: "grade", calls: [0, concepts * 2] },
  ]);

/** The rule that a tutor may draw (SK13, FE4), in its instructions: counted until the learner's history has it. */
const MAY_DRAW = { extraUntilCalibrated: FIGURE_RULE_TOKENS };

/**
 * What a tutor's reply may add to its output when it draws (D166): the figure, and, in a turn that asks for one, the
 * thinking at high effort before it. Counted at the high end.
 */
export const DRAWING_OUTPUT_TOKENS = FIGURE_OUTPUT_TOKENS + DRAW_THINKING_TOKENS;

/**
 * The tutor's looks at its figure (D166, D56): none, or up to `LOOKS_PER_FIGURE` a reply (the drawing, the spec and the
 * notes in; FINE or a fixed figure out: the job's profile, and at the high end its caps). `drafts`: two for the lesson's tutor, whose graded reply
 * may be written twice (D26), each draft's figure looked at.
 */
export const figureLooks = (drafts = 1): Part => ({ purpose: "figure_look", calls: [0, drafts * LOOKS_PER_FIGURE], mayAddInput: LOOK_MAY_ADD_INPUT, mayAddOutput: LOOK_MAY_ADD_OUTPUT });

/** An estimate for a page, or null if it takes longer than 1.5 s or fails: an estimate never blocks a page. */
export function quickEstimate<T>(work: () => Promise<T>): Promise<T | null> {
  const slow = new Promise<null>((r) => setTimeout(() => r(null), 1500).unref());
  return Promise.race([work(), slow]).catch(() => null);
}

/**
 * What each kind of learner action would cost with the models that do it (every button that calls
 * a model shows one). Counts are per click; profiles are the learner's own once calibrated.
 */
export async function estimateActions(ctx: EstimateContext, secondOpinion?: EstimateContext["config"]): Promise<Record<string, Estimate>> {
  const one = (purpose: Exclude<Purpose, "test">, calls: [number, number] = [1, 1]) => ({ purpose, calls });
  const entries: [string, Parameters<typeof estimateCalls>[1]][] = [
    // A tutor reply; graded-work questions are also checked, and rewritten (and checked) once if flagged (D26). A
    // question that asks for a picture carries the figures help (SK2, FE4). Its instructions say it may draw (until the
    // learner's history has them), a reply may hold a figure (SK13), and the tutor looks at its figure (D166). (The tutor
    // beside practice or a check: graded work is asked in a lesson.)
    ["tutor", [{ ...one("tutor", [1, 2]), ...MAY_DRAW, mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: DRAWING_OUTPUT_TOKENS }, one("integrity", [0, 2]), figureLooks()]],
    // A lesson's tutor (LC1): it is given the lesson's text, and its reply may end with a change to it (a section or
    // a worked example written again), whose new figures may need one call to fix them; and it may draw, as above. A
    // lesson that drew figures (FE4) carries their specs in its text: counted at the high end.
    ["lessonTutor", [{ ...one("tutor", [1, 2]), ...MAY_DRAW, extraInput: LESSON_TEXT_TOKENS, mayAddInput: FIGURE_HELP_TOKENS + LESSON_SUBJECT_GUIDANCE_TOKENS + LESSON_FIGURES_TEXT_TOKENS, mayAddOutput: CHANGE_TOKENS + DRAWING_OUTPUT_TOKENS }, one("integrity", [0, 2]), one("figures", [0, 1]), figureLooks(2)]],
    // A lesson's tutor asked about a photo of the learner's work from the phone (PT1): as above, with the picture.
    ["lessonTutorPhoto", [{ ...one("tutor", [1, 2]), ...MAY_DRAW, extraInput: LESSON_TEXT_TOKENS + 1600, mayAddInput: FIGURE_HELP_TOKENS + LESSON_SUBJECT_GUIDANCE_TOKENS + LESSON_FIGURES_TEXT_TOKENS, mayAddOutput: CHANGE_TOKENS + DRAWING_OUTPUT_TOKENS }, one("integrity", [0, 2]), one("figures", [0, 1]), figureLooks(2)]],
    // The tutor beside practice or a worksheet asked about a photo of the learner's work from the phone (PT1b): with the picture.
    ["tutorPhoto", [{ ...one("tutor", [1, 2]), ...MAY_DRAW, extraInput: 1600, mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: DRAWING_OUTPUT_TOKENS }, figureLooks()]],
    // The homework tutor (HW2): each reply reviewed before it is shown, and written and reviewed once more if it crosses the line; the assignment and the course's passages go with it.
    ["homeworkTutor", [{ ...one("tutor", [1, 2]), ...MAY_DRAW, extraInput: 2500, mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: DRAWING_OUTPUT_TOKENS }, one("integrity", [1, 2]), figureLooks(2)]],
    // The advisor (not a lesson's instructions: no rule to draw unasked); its page's own estimate, when it is quick enough, counts its instructions.
    ["advisor", [{ ...one("tutor"), mayAddInput: FIGURE_HELP_TOKENS, mayAddOutput: DRAWING_OUTPUT_TOKENS }, figureLooks()]],
    // An answer graded by a model (open answers, writing, tasks, explain-it checks), or its second opinion.
    ["grade", [one("grade")]],
    // Reading a photo of handwritten work sent from the phone.
    ["handwriting", [one("handwriting")]],
    // Reading one page of an assignment from its picture (HW1b): the picture in, the page's text out.
    ["assignmentPage", [one("assignment_page")]],
    // Grading a photo of handwritten work as it is (PH9): a grade, with the picture (most of a reading's input).
    ["gradePhoto", [{ purpose: "grade" as const, calls: [1, 1] as [number, number], extraInput: 1600 }]],
    // A lesson's practice problems, made when the learner gets to them (PD1): the set (asked for again, up to twice, while too few hold up) and a short review of an earlier concept.
    ["practice", [one("practice", [1, 4])]],
    // More check questions while checking: one call, once more if its reply can't be used.
    ["moreChecks", [one("checks", [1, 2])]],
    // A problem reported in the lesson: the tutor reads the whole lesson and judges it; once more if its correction couldn't be placed.
    ["report", [{ purpose: "tutor" as const, calls: [1, 2] as [number, number], extraInput: 3000 }]],

    // Teach-back: the student's questions; then the grade; a simplify pass; explaining again from memory.
    // (with no questions to ask, the explanation is graded at once)
    ["teach", [one("tutor"), one("grade", [0, 1])]],
    ["teachAnswer", [one("grade")]],
    ["simplify", [one("grade")]],
    ["reexplain", [one("grade")]],
    // Finishing a session: mistakes diagnosed (the focus and the review concept) and what it showed noted.
    ["finish", [one("diagnose", [0, 2]), one("transcript", [0, 1])]],
    // Lowering the target: one suggestion, maybe one retry.
    ["lower", [one("plan", [1, 2])]],
    // After approving a roadmap or additions: sorting new concepts into fields (in the background).
    ["sorting", [one("standing", [1, 3])]],
  ];
  const out = Object.fromEntries(await Promise.all(entries.map(async ([k, parts]) => [k, await estimateCalls(ctx, parts)] as const)));
  // A second opinion runs on the next grader model, not the one that graded first (D23).
  out.appeal = await estimateCalls(secondOpinion ? { ...ctx, config: secondOpinion } : ctx, [one("grade")]);
  return out;
}
