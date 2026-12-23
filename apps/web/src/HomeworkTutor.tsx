import { useEffect, useRef, useState } from "react";
import { LuMessageCircleQuestion } from "react-icons/lu";
import * as api from "./api.ts";
import { ActionCost, useActionEstimates, MoreWith } from "./CostEstimate.tsx";
import { GradedQuestion } from "./GradedQuestion.tsx";
import { MathText } from "./MathText.tsx";
import { selectionText } from "./selection.ts";
import { SendOrStop, sendsOnEnter, stopOnEscape, submitLikeItsButton, useReplyStop } from "./StopReply.tsx";
import { replyParts } from "./suggested.ts";

/** What Drill down asks, of the passage selected. */
export const DRILL = "Explain the idea under this.";
/** The most of a reply one drill goes under. */
const DRILL_CHARS = 2000;

/** A kept question: the learner's words, and the passage it goes under, if any (the lines after a blank one, each after a `>`). */
export function askedParts(text: string): { question: string; passage: string | null } {
  const at = text.search(/\n\n(?:>[^\n]*(?:\n|$))+$/);
  if (at < 0) return { question: text, passage: null };
  return { question: text.slice(0, at), passage: text.slice(at + 2).replace(/^> ?/gm, "") };
}

/** One message; a reply with the course's own words it quotes under it. */
export function HomeworkBubble({ message }: { message: api.HomeworkMessage }) {
  if (message.role === "user") {
    const { question, passage } = askedParts(message.text);
    return (
      <div className="bubble user">
        {passage && <blockquote><MathText text={passage} /></blockquote>}
        <GradedQuestion text={question} />
      </div>
    );
  }
  const { rest, cited } = replyParts(message.text);
  return (
    <div className="bubble assistant">
      <div data-reply><MathText text={rest} /></div>
      {cited && (
        <ul className="homework-cited" role="list">
          {cited.quotes.map((q) => (
            <li key={q.n}>[{q.n}] “{q.quote}”{message.source ? `, ${message.source}` : ""}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The homework tutor under a question (HW2): it helps the learner get there and never answers; each reply is checked
 * before it shows. **Drill down** goes under what is selected in a reply. The conversation is kept with the question.
 */
export function HomeworkTutor({ assignment, k, label, working, initial, turn, onKept }: {
  assignment: number;
  /** The question's key, and its number. */
  k: string;
  label: string;
  /** What is in its box now. */
  working: () => string;
  initial: api.HomeworkMessage[];
  /** Its turn under way when the page opened, or the last when it failed. */
  turn: api.TutorTurnView | null;
  /** The conversation as kept, after a turn. */
  onKept: (messages: api.HomeworkMessage[]) => void;
}) {
  const [open, setOpen] = useState(!!turn);
  const [question, setQuestion] = useState("");
  /** What was asked and is being answered. */
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(turn?.state === "failed" ? turn.error : null);
  const [picked, setPicked] = useState<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const stop = useReplyStop(() => boxRef.current?.focus());
  const costs = useActionEstimates();
  const live = useRef(true);
  const busy = asked !== null;

  /** A turn run to its end: true when it was answered. */
  async function follow(shown: string, run: (signal: AbortSignal) => Promise<api.HomeworkMessage[] | null>): Promise<boolean> {
    const signal = stop.begin();
    setAsked(shown);
    setError(null);
    try {
      // (It may have ended just before, or before Stop reached it: the conversation as kept says.)
      const read = async () => (await api.homeworkTutor(assignment)).messages.filter((m) => m.key === k);
      const kept = (await run(signal).catch((e) => (signal.aborted ? null : Promise.reject(e)))) ?? (await read());
      if (kept && live.current) onKept(kept);
      return !!kept && kept.length > initial.length;
    } catch (e) {
      if (live.current && !signal.aborted) setError((e as Error).message);
      return false;
    } finally {
      stop.finish(signal);
      if (live.current) setAsked(null);
    }
  }
  async function ask(words: string, drill?: string) {
    if (busy || !words) return;
    const typed = question;
    if (!drill) setQuestion("");
    setPicked(null);
    const shown = drill ? `${words}\n\n${drill.split("\n").map((l) => `> ${l}`).join("\n")}` : words;
    const done = await follow(shown, (signal) => api.askHomeworkTutor(assignment, k, { question: words, working: working(), ...(drill ? { drill } : {}) }, signal));
    // Not answered: the question goes back in the box.
    if (!done && !drill && live.current) setQuestion((now) => now || typed);
  }
  useEffect(() => {
    live.current = true;
    if (turn && turn.state !== "failed") void follow(turn.quote ? `${turn.asked}\n\n${turn.quote.split("\n").map((l) => `> ${l}`).join("\n")}` : turn.asked, (signal) => api.followHomeworkTutor(assignment, k, turn.id, signal));
    return () => void (live.current = false);
    // (Only the turn the page opened on.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // What is selected in one of its replies, for Drill down.
  useEffect(() => {
    if (!open) return;
    const look = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return setPicked(null);
      const range = sel.getRangeAt(0).cloneRange();
      const reply = (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement)?.closest("[data-reply]");
      if (!reply || !logRef.current?.contains(reply)) return setPicked(null);
      // Run past the reply (a triple click on its last paragraph does): only what is in it.
      if (!reply.contains(range.endContainer)) range.setEnd(reply, reply.childNodes.length);
      setPicked(selectionText(range).slice(0, DRILL_CHARS) || null);
    };
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, [open]);

  const count = initial.filter((m) => m.role === "user").length;
  if (!open) {
    return (
      <button type="button" className="btn ghost small" onClick={() => setOpen(true)}>
        <LuMessageCircleQuestion aria-hidden="true" />
        Ask the tutor{count ? ` (${count})` : ""}
      </button>
    );
  }
  const replies = initial.some((m) => m.role === "assistant");
  return (
    <section className="homework-tutor" aria-label={`The tutor, on question ${label}`}>
      <div className="head-row">
        <strong>The tutor, on question {label}</strong>
        <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Hide</button>
      </div>
      <div className="tutor-log" ref={logRef}>
        {!initial.length && !busy && <p className="muted">Say what you have tried, or where you are stuck. The tutor sees your working, and helps you get there: it never gives the answer or writes a step for you.</p>}
        {initial.map((m) => <HomeworkBubble key={m.id} message={m} />)}
        {asked !== null && <HomeworkBubble message={{ id: 0, key: k, role: "user", text: asked }} />}
        {busy && <p className="muted thinking" role="status">Writing the reply, and checking that it doesn't do the work for you</p>}
      </div>
      {replies && (
        <div className="actions">
          {/* (Pressed without taking the selection away.) */}
          <button type="button" className="btn secondary small" disabled={!picked || busy} onMouseDown={(e) => e.preventDefault()} onClick={() => picked && void ask(DRILL, picked)}>Drill down</button>
          <span className="hint">{picked ? "Explains the idea under what you selected." : "Select a sentence in a reply to go to the idea under it."}</span>
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      <form
        className="homework-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question.trim());
        }}
      >
        <div className="chat-box" onClick={(e) => e.target === e.currentTarget && boxRef.current?.focus()}>
          <textarea
            ref={boxRef}
            rows={1}
            value={question}
            maxLength={4000}
            aria-label={`Ask the tutor about question ${label}`}
            placeholder="What have you tried? Where are you stuck?"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (stopOnEscape(e, busy, () => stop.stop())) return;
              if (sendsOnEnter(e)) submitLikeItsButton(e.currentTarget.form);
            }}
          />
          <SendOrStop busy={busy} onStop={() => stop.stop()}>
            <button type="submit" className="btn" disabled={!question.trim()}>Ask</button>
          </SendOrStop>
        </div>
        <div className="tutor-foot">
          <ActionCost estimate={costs?.homeworkTutor} per="a reply" />
          {costs?.homeworkTutor && <MoreWith most={costs.homeworkTutorMore} />}
        </div>
      </form>
    </section>
  );
}
