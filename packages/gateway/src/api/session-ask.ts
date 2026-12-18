import { z } from "zod";
import { sketchHelpFor } from "../draw/sketch.ts";
import { CancelledError, ModelCallError, chainFor, resolveTarget, streamWithFallback } from "../models/runtime.ts";
import { notesPrompt } from "../notes/notes.ts";
import { tutorSystemPrompt } from "../session/grading.ts";
import { checkGradedReply, GRADED_RULES, NO_OUTSIDE_HELP_REPLY, SAFE_FALLBACK } from "../session/integrity.ts";
import { drawsGeometry } from "../session/subject-fit.ts";
import { WORKSHEET_SKILL_PACKS } from "../session/suggested.ts";
import { tutorBrief } from "../standing/transcript.ts";
import { withUsage } from "../usage/scope.ts";
import { readJsonBody } from "./http.ts";
import { openCheckGuard } from "./practice-ask.ts";
import type { LessonContext } from "./session-context.ts";
import { friendlyModelError } from "./setup.ts";

const AskSchema = z.strictObject({
  question: z.string().trim().min(1).max(4000),
  /** A passage the learner highlighted in the session and is asking about, or a problem of the lesson put to the tutor from its card. */
  quote: z.string().trim().max(6000).optional().nullable(),
  /** The quote is a problem the learner is working on, or a graph they drew (GC6), not a passage of the lesson. */
  about: z.enum(["problem", "graph"]).optional(),
  /** The learner says this is about graded work (DESIGN §11). */
  graded: z.boolean().optional(),
});

const PROBLEM_NOTE = "\n\n(The lines starting with > just above are a problem of this lesson that the learner is working on and may not have answered yet; this question is about it. Help with a hint or a guiding question; don't work it out for them or give its answer.)";
const GRAPH_NOTE = "\n\n(The lines starting with > just above are a graph the learner drew in the Graph tab, as a graph block: its functions one a line, and the range of x. This question is about it. You may draw it, or a graph that helps, in a graph block of your own.)";
const PASSAGE_NOTE = "\n\n(The lines starting with > just above are a passage the learner highlighted in this lesson; this question is about it.)";

/** One question put to the tutor: what the model is told, and where its words go. */
interface TutorTurn {
  ctx: LessonContext;
  /** The question as kept in the conversation: the quote, if any, after it. */
  question: string;
  /** What the tutor is told about the quote after the question (empty with no quote). */
  quoteNote: string;
  /** The sketch help, when the question asks for a picture (SK2); else empty. */
  sketchHelp: string;
  /** The conversation so far, as text. */
  transcript: string;
  system: string;
  send: (event: string, data: unknown) => void;
  abort: AbortController;
}

/** The question with a highlighted passage after it as a quote. The question comes first, so whatever reads the start of a message reads the question. */
function withQuote(asked: string, quote: string | null | undefined): string {
  if (!quote) return asked;
  const quoted = quote.split("\n").map((l) => `> ${l}`).join("\n");
  return `${asked}\n\n${quoted}`;
}

/** What the tutor is told the quoted lines are. */
function quoteNoteFor(quote: string | null | undefined, about: "problem" | "graph" | undefined): string {
  if (!quote) return "";
  if (about === "problem") return PROBLEM_NOTE;
  if (about === "graph") return GRAPH_NOTE;
  return PASSAGE_NOTE;
}

/** The tutor's instructions for this lesson: the goal, the concept, the key ideas, and what is known of the learner. */
function tutorSystem(ctx: LessonContext): string {
  const { store, goal, assets, bp } = ctx;
  const conceptId = bp.focus?.conceptId ?? null;
  const keyIdeas = assets.lesson ? assets.lesson.keyIdeas.join("; ") : null;
  const aboutLearner = [tutorBrief(store, goal, conceptId), notesPrompt(store, goal, conceptId)].filter(Boolean).join("\n\n") || null;
  const worksheet = !!bp.focus && WORKSHEET_SKILL_PACKS.includes(bp.focus.pack);
  const geometry = drawsGeometry(goal, bp.focus);
  const prompt = tutorSystemPrompt(goal, bp.focus?.title ?? null, keyIdeas, aboutLearner, { worksheet, geometry });
  return withCheckGuard(ctx, prompt);
}

/** A finished lesson's tutor (LS3) is open outside the lesson, so a check of the goal open meanwhile is kept from it, as from the practice tutor. */
function withCheckGuard(ctx: LessonContext, prompt: string): string {
  if (ctx.session.status !== "done") return prompt;
  const guard = openCheckGuard(ctx.store, ctx.goal);
  if (!guard) return prompt;
  return [prompt, guard].join("\n");
}

/** The message the tutor's model gets: the conversation so far, the question, the note about its quote, and the sketch help when it asks for a picture. */
function tutorMessage(turn: TutorTurn): string {
  const { transcript } = turn;
  const before = transcript ? `Conversation so far:\n${transcript}\n\nLearner: ` : "";
  return `${before}${turn.question}${turn.quoteNote}${turn.sketchHelp}`;
}

/** One call to the tutor's model. `extra` is added to its instructions; `live` streams the words as they are written. */
function callTutor(turn: TutorTurn, extra: string | null, onDelta: (d: string) => void, live = false) {
  const { ctx } = turn;
  return withUsage({ purpose: "tutor", role: "tutor", goalId: ctx.goal.id, sessionId: ctx.session.id }, () =>
    streamWithFallback(
      ctx.deps.streamer,
      chainFor(ctx.config, "tutor"),
      ctx.config,
      {
        systemPrompt: extra ? `${turn.system}\n\n${extra}` : turn.system,
        messages: [{ role: "user", content: tutorMessage(turn), timestamp: Date.now() }],
      },
      onDelta,
      resolveTarget,
      { maxTokens: 4000, signal: turn.abort.signal, live },
    ),
  );
}

/** The course forbids help on graded work: no model call at all. */
function refuseGradedHelp(turn: TutorTurn): string {
  const { ctx } = turn;
  turn.send("delta", { text: NO_OUTSIDE_HELP_REPLY });
  ctx.store.addJournal(ctx.goal.id, "integrity", `Asked the tutor about graded work ("${turn.question.slice(0, 120)}"); this course allows no outside help, so it didn't engage.`);
  return NO_OUTSIDE_HELP_REPLY;
}

/** What the journal says happened to a reply that was rewritten. */
function rewriteNote(rewritten: boolean, stillGhostwritten: boolean): string {
  if (!rewritten) return "";
  if (stillGhostwritten) return "; rewritten, then replaced with a safe reply";
  return "; rewritten once";
}

/** Graded work: write the whole reply, have a second model check it, and only then show it. */
async function checkedGradedReply(turn: TutorTurn): Promise<string> {
  const { ctx, question } = turn;
  const { store, goal } = ctx;
  const usage = { goalId: goal.id, sessionId: ctx.session.id };
  turn.send("checking", {});
  let draft = (await callTutor(turn, GRADED_RULES, () => {})).text.trim();
  // The check stops too if the learner closes the drawer.
  const checker = { ...ctx.llm, signal: turn.abort.signal };
  let verdict = await withUsage(usage, () => checkGradedReply(checker, goal, question, draft));
  let rewritten = false;
  if (verdict.ghostwritten) {
    rewritten = true;
    draft = (await callTutor(turn, `${GRADED_RULES}\n\nA reviewer rejected your previous reply because: ${verdict.reason} Answer again without doing the graded work.`, () => {})).text.trim();
    verdict = await withUsage(usage, () => checkGradedReply(checker, goal, question, draft));
  }
  const reply = verdict.ghostwritten ? SAFE_FALLBACK : draft;
  turn.send("delta", { text: reply });
  store.addJournal(goal.id, "integrity", `Tutor help on graded work: "${question.slice(0, 120)}" — reply checked for ghost-writing${rewriteNote(rewritten, verdict.ghostwritten)}.`);
  return reply;
}

/** The tutor's reply, sent to the page: as it is written, or, about graded work, only once checked (or not at all). */
async function tutorReply(turn: TutorTurn, graded: boolean | undefined): Promise<string> {
  if (!graded) {
    // Read as it is written; a reply about graded work is checked whole first.
    const answer = await callTutor(turn, null, (d) => turn.send("delta", { text: d }), true);
    return answer.text.trim();
  }
  if (turn.ctx.goal.integrity === "no_outside_help") return refuseGradedHelp(turn);
  return checkedGradedReply(turn);
}

/** POST /ask — the tutor answers a question in context, streamed. */
export async function askTutor(ctx: LessonContext): Promise<void> {
  const { store, res } = ctx;
  const sessionId = ctx.session.id;
  const { question: asked, quote, graded, about } = AskSchema.parse(await readJsonBody(ctx.req));
  // Worked out before anything is kept or streamed: a closed-book check open refuses the question.
  const system = tutorSystem(ctx);
  // A highlighted passage travels with the question: kept in the conversation as a quote after it,
  // and given to the tutor as the thing being asked about.
  const question = withQuote(asked, quote);
  const history = store.tutorMessages(sessionId).slice(-10);
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const transcript = history.map((m) => `${m.role === "user" ? "Learner" : "Tutor"}: ${m.text}`).join("\n\n");
    // The learner's own words are read for a request to draw, not the passage they quote.
    const turn: TutorTurn = { ctx, question, quoteNote: quoteNoteFor(quote, about), sketchHelp: sketchHelpFor(asked), transcript, system, send, abort };
    const reply = await tutorReply(turn, graded);
    // Stopped (Stop pressed, or the page left): nothing is kept, so no question is left without its answer.
    if (abort.signal.aborted) throw new CancelledError();
    // The question and its reply are kept together, or neither is.
    store.db.tx(() => {
      store.addTutorMessage(sessionId, "user", question);
      store.addTutorMessage(sessionId, "assistant", reply);
    });
    send("done", {});
  } catch (err) {
    const msg = err instanceof ModelCallError ? friendlyModelError(err.message, err.ref.split("/")[0] ?? "The model") : "The tutor couldn't answer.";
    if (!abort.signal.aborted) send("error", { message: msg });
  }
  res.end();
}
