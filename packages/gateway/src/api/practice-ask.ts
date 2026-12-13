import { z } from "zod";
import { loadConfig } from "../config.ts";
import { chainFor, ModelCallError, resolveTarget, streamWithFallback } from "../models/runtime.ts";
import { tutorSystemPrompt } from "../session/grading.ts";
import { tutorBrief } from "../standing/transcript.ts";
import { notesPrompt } from "../notes/notes.ts";
import { withUsage } from "../usage/scope.ts";
import type { Goal, Store } from "../state/store.ts";
import { HttpError, readJsonBody } from "./http.ts";
import { modelErrorMessage, openEventStream, toHttp, type PracticeContext } from "./practice-shared.ts";

/** What the tutor beside a practice page or a worksheet is asked: the question, what it is about, and the conversation so far (kept by the page). */
const PracticeAskSchema = z.strictObject({
  question: z.string().trim().min(1).max(4000),
  /** A problem put to the tutor from its card, or a passage highlighted on the page. */
  quote: z.string().trim().max(6000).optional().nullable(),
  about: z.enum(["problem"]).optional(),
  /** The concept being practised, when the page is about one. */
  conceptId: z.string().max(64).optional().nullable(),
  history: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), text: z.string().max(8000) })).max(10).default([]),
});
type PracticeAsk = z.infer<typeof PracticeAskSchema>;

type Concept = ReturnType<Store["conceptWithGoal"]>["concept"];

/** The goal the question is asked in, and the concept being practised when the page is about one (it must be the goal's). */
function goalAndConcept(store: Store, slug: string, conceptId: string | null | undefined): { goal: Goal; concept: Concept | null } {
  try {
    const goal = store.getGoal(slug);
    if (!conceptId) return { goal, concept: null };
    const found = store.conceptWithGoal(conceptId);
    if (found.goal.id !== goal.id) throw new HttpError(404, "not_found", "That concept isn't in this goal.");
    return { goal, concept: found.concept };
  } catch (err) {
    toHttp(err);
  }
}

/** The tutor's instructions: the goal, the concept and what it knows of the learner, then how to help with practice. */
function tutorInstructions(store: Store, goal: Goal, concept: Concept | null): string {
  const conceptId = concept?.id ?? null;
  const aboutLearner = [tutorBrief(store, goal, conceptId), notesPrompt(store, goal, conceptId)].filter(Boolean).join("\n\n");
  return [
    tutorSystemPrompt(goal, concept?.title ?? null, null, aboutLearner || null),
    "The learner is practising problems, outside a lesson. For a problem they are working on, give a hint or a guiding question; don't work it out for them or give its answer.",
  ].join("\n");
}

/** What the quoted lines are, said to the tutor after the question; nothing when nothing is quoted. */
function quoteNote(body: PracticeAsk): string {
  if (!body.quote) return "";
  if (body.about === "problem") {
    return "\n\n(The lines starting with > just above are a practice problem the learner is working on and may not have answered yet; this question is about it. Help with a hint or a guiding question; don't work it out for them or give its answer.)";
  }
  return "\n\n(The lines starting with > just above are a passage the learner highlighted on the page; this question is about it.)";
}

/** The one message the tutor is sent: the conversation so far, then the question (with what it quotes, each line after a `>`). */
function tutorMessage(body: PracticeAsk): string {
  let question = body.question;
  if (body.quote) {
    const quoted = body.quote.split("\n").map((l) => `> ${l}`).join("\n");
    question = `${body.question}\n\n${quoted}`;
  }
  const transcript = body.history.map((m) => `${m.role === "user" ? "Learner" : "Tutor"}: ${m.text}`).join("\n\n");
  if (!transcript) return `${question}${quoteNote(body)}`;
  return `Conversation so far:\n${transcript}\n\nLearner: ${question}${quoteNote(body)}`;
}

/**
 * The tutor beside practice, outside a lesson (PT2): `POST /api/goals/:slug/practice/ask`, streamed
 * as the lesson's tutor is. The same tutor (the goal, the concept, what it knows of the learner),
 * with no lesson behind it; the conversation is the page's and is not kept.
 */
export async function askPracticeTutor({ deps, store, home, req, res }: PracticeContext, slug: string): Promise<void> {
  const body = PracticeAskSchema.parse(await readJsonBody(req, 200_000));
  const { goal, concept } = goalAndConcept(store, slug, body.conceptId);
  // A starting-point check or a checkpoint is closed-book: while one of this goal is open, this tutor waits.
  if (store.db.get("SELECT 1 AS open FROM assessments WHERE goal_id = ? AND status = 'open'", goal.id)) throw new HttpError(409, "exam_open", "A check of this goal is open, and it is closed-book: the tutor is here again once it is finished.");
  const config = await loadConfig(home);
  if (!config.models.primary) throw new HttpError(409, "no_model", "Connect a model first.");
  const { send, abort } = openEventStream(res);
  try {
    const systemPrompt = tutorInstructions(store, goal, concept);
    const content = tutorMessage(body);
    await withUsage({ purpose: "tutor", role: "tutor", goalId: goal.id }, () =>
      streamWithFallback(
        deps.streamer,
        chainFor(config, "tutor"),
        config,
        { systemPrompt, messages: [{ role: "user", content, timestamp: Date.now() }] },
        (d) => send("delta", { text: d }),
        resolveTarget,
        { maxTokens: 4000, signal: abort.signal, live: true },
      ),
    );
    send("done", {});
  } catch (err) {
    const msg = err instanceof ModelCallError ? modelErrorMessage(err) : "The tutor couldn't answer.";
    if (!abort.signal.aborted) send("error", { message: msg });
  }
  res.end();
}
