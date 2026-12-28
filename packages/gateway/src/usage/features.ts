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

/** A tutor's reply at its most: asked for again, and with a drawing (and what else it may carry, in and out). */
const more = (reply: Part, input = 0, output = 0, drafts = 1): Part[] => [
  { ...reply, calls: [1, 2], mayAddInput: FIGURE_HELP_TOKENS + input, mayAddOutput: DRAWING_OUTPUT_TOKENS + output },
  figureLooks(drafts),
];
/** The same for a reply whose usual estimate is worked out elsewhere (a goal's tutor, the advisor). */
export const withDrawing = (reply: Part, input = 0): Part[] => more(reply, input);

/** A photo of the learner's work, as a picture. */
const PHOTO_TOKENS = 1600;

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
  const tutor: Part = { ...one("tutor"), among: "plain", ...MAY_DRAW };
  const homeworkTutor: Part = { ...tutor, extraInput: 2500 };
  const lessonTutor: Part = { ...one("tutor"), among: "lesson", extraUntilCalibrated: FIGURE_RULE_TOKENS + LESSON_TEXT_TOKENS };
  const entries: [string, Parameters<typeof estimateCalls>[1]][] = [
    // A tutor's reply (beside practice, a check or a worksheet), as it usually is (FX7): one call. What only some replies
    // carry is apart, in the entry named `…More`: a drawing (the figures help in, a figure and its thinking out, SK2, FE4,
    // and the tutor's looks at it, D166), a reply that can't be used asked for again.
    ["tutor", [tutor]],
    ["tutorMore", more(tutor)],
    // A lesson's tutor (LC1): it is given the lesson's text (until the learner's own lessons say so). More: a change to the
    // lesson at the end of the reply, whose figures may need a call to fix them, the specs of figures the lesson drew
    // (FE4), and for graded work a check of the reply, and it written and checked again if flagged (D26).
    ["lessonTutor", [lessonTutor]],
    ["lessonTutorMore", [...more(lessonTutor, LESSON_SUBJECT_GUIDANCE_TOKENS + LESSON_FIGURES_TEXT_TOKENS, CHANGE_TOKENS, 2), one("integrity", [0, 2]), one("figures", [0, 1])]],
    // Asked about a photo of the learner's work from the phone (PT1, PT1b): as above, with the picture.
    ["lessonTutorPhoto", [{ ...lessonTutor, extraInput: PHOTO_TOKENS }]],
    ["tutorPhoto", [{ ...tutor, extraInput: PHOTO_TOKENS }]],
    // The homework tutor (HW2): the assignment and the course's passages go with each question, and each reply is reviewed
    // before it is shown; more: written and reviewed once more when it crosses the line, or a drawing.
    ["homeworkTutor", [homeworkTutor, one("integrity")]],
    ["homeworkTutorMore", [...more(homeworkTutor, 0, 0, 2), one("integrity", [1, 2])]],
    // The advisor (not a lesson's instructions: no rule to draw unasked); its page's own estimate, when it is quick enough, counts its instructions.
    ["advisor", [{ ...one("tutor"), among: "plain" }]],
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
    // More check questions while checking: one call (once more if its reply can't be used), and their answers worked out
    // again independently (LQ2).
    ["moreChecks", [one("checks", [1, 2]), one("proofs", [0, 1])]],
    // A problem reported in the lesson: the tutor reads the whole lesson and judges it; once more if its correction couldn't be placed.
    ["report", [{ purpose: "tutor" as const, calls: [1, 2] as [number, number], among: "lesson" as const, extraInput: 3000 }]],

    // Teach-back: the student's questions; then the grade; a simplify pass; explaining again from memory.
    // (with no questions to ask, the explanation is graded at once)
    ["teach", [{ ...one("tutor"), among: "lesson" }, one("grade", [0, 1])]],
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
