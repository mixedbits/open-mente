import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../config.ts";
import { chainFor, ModelCallError, type Streamer } from "../models/runtime.ts";
import { gradeOpenAnswer, type GradePhoto } from "../session/grading.ts";
import { practicePack } from "../packs/registry.ts";
import { shownInPractice } from "../packs/math/pack.ts";
import type { BaseItem, GradeResult } from "../packs/types.ts";
import { StateError, type Goal, type ItemRow, type Store } from "../state/store.ts";
import { bandOf } from "../learner/band.ts";
import type { Verifier } from "../verify/verifier.ts";
import type { ArtLibrary } from "../art/library.ts";
import { VerifierError } from "../verify/verifier.ts";
import { abortOnClose, HttpError } from "./http.ts";
import { friendlyModelError, type SetupDeps } from "./setup.ts";
import type { LearnerDeps } from "./learner.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";

export interface PracticeDeps extends SetupDeps, LearnerDeps {
  verifier?: Verifier;
  /** Live OpenRouter prices, for estimates. */
  openrouterPrices?: OpenRouterPrices;
  art?: ArtLibrary;
}

/** What every practice or worksheet route works with: resolved once by the router and handed to the route. */
export interface PracticeContext {
  deps: PracticeDeps;
  store: Store;
  /** The OpenMente home folder (config and the goals' workspaces). */
  home: string;
  req: IncomingMessage;
  res: ServerResponse;
}

/** A reply streamed as server-sent events: `send` writes one event; `abort` fires when the browser goes away. */
export interface EventStream {
  send: (event: string, data: unknown) => void;
  abort: AbortController;
}

/** Start a server-sent-events reply (status 200). From here on a failure is an `error` event, not a status code. */
export function openEventStream(res: ServerResponse): EventStream {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = abortOnClose(res);
  return { send, abort };
}

/** A model failure as the learner is told of it: which provider, and what went wrong. */
export function modelErrorMessage(err: ModelCallError): string {
  return friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model");
}

/** A failure of the state, the checker or a model as the HTTP error the browser gets; anything else is thrown as it is. */
export function toHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
  if (err instanceof VerifierError) throw new HttpError(503, "verifier", `The checker had a problem: ${err.message}`);
  if (err instanceof ModelCallError) throw new HttpError(502, "grader", modelErrorMessage(err));
  throw err;
}

/** The feature an item's standing exam bills to (U2); undefined for ordinary items and per-goal assessments. */
export function examFeature(store: Store, assessmentId: string | null): "standing_exam" | "original_work" | undefined {
  if (!assessmentId) return undefined;
  const exam = store.db.get<{ kind: string }>("SELECT kind FROM standing_exams WHERE id = ?", assessmentId);
  if (!exam) return undefined;
  return exam.kind === "original_work" ? "original_work" : "standing_exam";
}

/**
 * The model for a second opinion: the first grader-chain model that didn't grade the original, so
 * it's a genuinely independent read. With only one model connected, that model grades it afresh.
 */
export function secondOpinionConfig(config: Config, originalModel: string | null): { config: Config; model: string | null; different: boolean } {
  const chain = chainFor(config, "grader");
  const others = chain.filter((ref) => ref !== originalModel);
  if (others.length === 0) return { config, model: chain[0] ?? null, different: false };
  // Only the other models, in order: if one fails, the fallback mustn't be the original grader.
  const [first, ...rest] = others;
  return {
    config: { ...config, models: { ...config.models, primary: first, fallbacks: rest, roles: { ...config.models.roles, grader: first } } },
    model: first!,
    different: originalModel !== null,
  };
}

/**
 * Problems answered as a lesson's check-in problem is (PW2, D110): in math and science, the steps and the answer in
 * one box, graded by a model on the working and on reaching the answer the checker proved. Those checked by code
 * from one line (a number, a formula, a quantity), in practice and in a checkpoint or starting-point check alike (PW3);
 * not in a standing exam while it is open (its second opinions grade the answer line), and not for the youngest, who
 * give the answer only. A model-graded answer to one of them is always a worked answer: code grades carry no model.
 */
export const WORKED_TYPES = new Set(["numeric", "expression", "quantity"]);
export function workedItem(row: Pick<ItemRow, "pack" | "type" | "standingExam">, goal: Pick<Goal, "audienceGrade">): boolean {
  return (row.pack === "math" || row.pack === "science") && WORKED_TYPES.has(row.type) && !row.standingExam && bandOf(goal.audienceGrade)?.id !== "k2";
}

/** What of a problem a worked answer is graded against. */
export type WorkedProblem = { prompt: string; answer?: string; solution: string; sigFigs?: number | null };

/** Grade a worked answer as a lesson's check-in problem is graded: the working and the final result, held to the proved answer. */
export async function gradeWorked(deps: { streamer: Streamer; config: Config }, goal: Goal, item: WorkedProblem, text: string, photo?: GradePhoto): Promise<GradeResult & { transcript?: string }> {
  const g = await gradeOpenAnswer(
    deps,
    goal,
    {
      question: item.prompt,
      rubric: [
        `Sets the problem up and carries each step out correctly (one correct route, not the only one: ${item.solution.slice(0, 1500)})`,
        "Reaches the correct final result",
        // A quantity whose data sets its precision (the code check held this too).
        ...(item.sigFigs ? [`Gives the final result to ${item.sigFigs} significant figures, with its unit (another number of significant figures is not right)`] : []),
      ],
      kind: "problem",
      answer: item.answer ?? null,
      // The answer was proved by the checker when the problem was written.
      verified: !!item.answer,
    },
    text,
    [],
    photo,
  );
  return { correct: g.score >= 0.8, score: g.score, feedback: g.feedback, grader: "llm", model: g.model, ...(g.transcript !== undefined ? { transcript: g.transcript } : {}) };
}

/**
 * A concept's problems as its practice page shows them: not an open assessment's (they stay with it), not a
 * worksheet's (answered on the worksheet), nor a programming problem written for a pure-math concept (kept, not shown).
 */
export function practiceItems(store: Store, c: Parameters<typeof shownInPractice>[1] & { id: string }): ItemRow[] {
  const onSheet = store.worksheetItemIds(c.id);
  return store.items(c.id).filter((i) => !i.examOpen && !onSheet.has(i.id) && shownInPractice(i, c));
}

/** The attempts on a problem as the browser sees them: while its exam is open, only that each was recorded. */
function publicAttempts(row: ItemRow) {
  return row.attempts.map((a) => {
    if (row.examOpen) {
      return { kind: a.kind, response: a.response, working: a.working, correct: false, score: 0, feedback: null, model: null, ts: a.ts, appeal: null, recorded: true };
    }
    return { kind: a.kind, response: a.response, working: a.working, correct: a.correct, score: a.score, feedback: a.feedback, model: a.model, ts: a.ts, appeal: a.appeal };
  });
}

/** Model-graded: the learner may ask for a second opinion on their latest answer. */
function secondOpinionOffered(row: ItemRow, pack: ReturnType<typeof practicePack>, item: BaseItem): boolean {
  if (row.examOpen) return false;
  // (A worked answer (PW2) is model-graded too: a number, formula or quantity graded by a model was worked.)
  const modelGradedKind = !!pack?.appealable?.(item as never) || WORKED_TYPES.has(row.type);
  if (!modelGradedKind) return false;
  const latestAnswer = [...row.attempts].reverse().find((a) => a.kind === "answer");
  return !!latestAnswer?.model;
}

/**
 * The first answer's score as the browser sees it: null before any answer, and 0 while its exam is open, so an
 * answered question still reads as answered and nothing of how it did shows (CQ2: an answer changed until it is right).
 */
function shownFirstScore(row: ItemRow): number | null {
  const first = row.attempts[0];
  if (!first) return null;
  if (row.examOpen) return 0;
  return first.score;
}

/** What the browser sees: the problem, and the answer/solution only once attempted or revealed. */
export function publicItem(row: ItemRow) {
  const pack = practicePack(row.pack);
  const item = (pack ? pack.schema.parse(row.body) : row.body) as BaseItem;
  // Exam rules (M6): while its assessment is open, an answered question shows only that it was recorded.
  const done = row.attempts.length > 0 && !row.examOpen;
  // An identify question names its artist and date, so it keeps them hidden until answered right or revealed.
  const solutionShown = done && (row.type !== "identify" || row.attempts.some((a) => a.correct || a.kind === "reveal"));
  return {
    id: row.id,
    pack: row.pack,
    ...(pack ? pack.publicView(item) : { type: item.type, prompt: item.prompt, hints: item.hints, difficulty: item.difficulty }),
    attempts: publicAttempts(row),
    exam: row.examOpen,
    standingExam: row.standingExam,
    appealable: secondOpinionOffered(row, pack, item),
    firstScore: shownFirstScore(row),
    // The batch it was made in, for how it was made (PX2).
    recordId: row.recordId,
    ...(solutionShown ? { solution: item.solution, ...(pack ? pack.revealView(item) : {}) } : {}),
  };
}
