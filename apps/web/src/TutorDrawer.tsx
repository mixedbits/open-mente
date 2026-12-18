import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Estimate, LessonChangeMade, SessionView } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { isGraphBlock } from "./graphSaved.ts";
import { ActionCost, useActionEstimates } from "./CostEstimate.tsx";
import { keptAfterStop, SendOrStop, stopOnEscape, StoppedNote, StopStatus, useReplyStop } from "./StopReply.tsx";
import { MathText } from "./MathText.tsx";
import { replyParts, type OfferedWorksheet } from "./suggested.ts";
import { SuggestedGoals, useStartedGoals } from "./SuggestedGoals.tsx";
import { TutorArtworks } from "./TutorArtworks.tsx";
import { WorkedAnswer } from "./WorkedAnswer.tsx";

/** The longest question a tutor takes. */
const QUESTION_MAX = 4000;

/** A message of a conversation with the tutor; `stopped`: a reply stopped before it finished (TS1), shown here only. */
export type TutorMessage = SessionView["messages"][number] & { stopped?: boolean };

/**
 * How a question reaches a tutor: the lesson's (kept with the lesson), or the one beside practice (kept by the page).
 * The lesson's tutor resolves with the change it made to the lesson, if any (LC1).
 */
export type TutorSend = (
  question: string,
  onDelta: (text: string) => void,
  opts: { graded: boolean; onChecking: () => void; /** Stops the reply (Stop pressed). */ signal: AbortSignal; quote: string | null; /** The quote is a problem being worked on. */ problem: boolean; /** The quote is a graph from the Graph tab (GC6). */ graph: boolean; /** The conversation before this question. */ history: TutorMessage[]; /** The lesson's tutor is making a change it wrote (LC1). */ onChanging: () => void },
) => Promise<LessonChangeMade | void>;


/** What is asked when a quote is sent with an empty box. */
function askedOf(problem: boolean, graph: boolean): string {
  if (problem) return "Can you help me get started on this problem?";
  if (graph) return "Can you explain this graph?";
  return "Can you explain this?";
}

/**
 * The conversation without a stopped turn at its end (TS1): it was never kept, so it goes when the next question is
 * asked, as it would after a reload, and the tutor isn't told of it.
 */
export function withoutStopped(messages: TutorMessage[]): TutorMessage[] {
  if (!messages.at(-1)?.stopped) return messages;
  return messages.slice(0, -2);
}

/** Where a reply not yet shown is: still being written or checked, or stopped. */
function NoReplyYet({ stopped, checking }: { stopped: boolean; checking: boolean }) {
  if (stopped) return <StoppedNote />;
  return <span className="muted thinking">{checking ? "Checking the reply" : "Thinking"}</span>;
}

/** A user message that ends with a blank line and quoted lines ("> …"): the question, then the highlighted passage. */
function quoted(text: string): { quote: string | null; rest: string } {
  const lines = text.split("\n");
  let n = lines.length;
  while (n > 0 && lines[n - 1]!.startsWith(">")) n--;
  // Only the app's own shape counts: a question, a blank line, then the quote.
  if (n === lines.length || n < 2 || lines[n - 1] !== "") return { quote: null, rest: text };
  return { quote: lines.slice(n).map((l) => l.replace(/^> ?/, "")).join("\n"), rest: lines.slice(0, n - 1).join("\n").trim() };
}

/** A sketch in the lesson's Sketchbook, to find the reply it was drawn in (SK13): the reply's id, the sketch's lines, and when it was saved. */
export interface SketchReply {
  messageId: number;
  block: string;
  at: string;
}

/** A sketch block in a reply's text: its lines up to the closing fence. */
const SKETCH_FENCE = /```sketch[ \t]*\n([\s\S]*?)```/gi;

/** Whether a message is a reply holding this very sketch, whole (not one that only starts with it). */
function drewExactly(m: TutorMessage, block: string): boolean {
  if (m.role !== "assistant") return false;
  return [...m.text.matchAll(SKETCH_FENCE)].some((f) => (f[1] ?? "").trim() === block);
}

/**
 * The place in the conversation of the reply a sketch was drawn in, or -1: by the reply's id; else (a turn asked on this
 * page has no id yet) a reply holding the same sketch whole, the one saved when it was, else the latest.
 */
export function replyWithSketch(messages: TutorMessage[], sketch: SketchReply): number {
  const byId = messages.findIndex((m) => m.role === "assistant" && m.id === sketch.messageId);
  if (byId >= 0) return byId;
  const same = messages.findIndex((m) => m.ts === sketch.at && drewExactly(m, sketch.block));
  if (same >= 0) return same;
  return messages.findLastIndex((m) => drewExactly(m, sketch.block));
}

/** Scrolls a message of the conversation into view and gives it focus (nothing when it isn't there). */
function showReply(log: HTMLElement | null, at: number) {
  const bubble = at < 0 ? null : log?.querySelector<HTMLElement>(`[data-message="${at}"]`);
  if (!bubble) return;
  bubble.setAttribute("tabindex", "-1");
  bubble.scrollIntoView({ block: "start" });
  bubble.focus();
}

/** The tutor's panel: the conversation, what is being asked about, and the question box. Beside a lesson, and beside practice (PT2). */
export function TutorDrawer({
  initial,
  send,
  concept = null,
  gradedOption = true,
  formulas = false,
  intro = "Stuck on something in the lesson? Ask. For practice problems, the tutor gives hints, not answers.",
  slug,
  onGoalStarted,
  onOpenGoal,
  onWorksheet,
  open,
  onClose,
  quote,
  quoteIsProblem = false,
  onClearQuote,
  onRestoreQuote,
  onKeep,
  title = "Ask the tutor",
  estimate,
  goalsFrom,
  onClear,
  canAsk = true,
  reread,
  renderChange,
  reveal = null,
}: {
  /** The conversation so far. */
  initial: TutorMessage[];
  send: TutorSend;
  /** What is being studied: named on a worksheet the tutor offers. */
  concept?: string | null;
  /** Offer "This is for graded work" (a lesson's tutor). */
  gradedOption?: boolean;
  /** A math or science chat: the question box has the formula editor and symbols, and shows the question as it reads. */
  formulas?: boolean;
  /** What an empty conversation says. */
  intro?: string;
  /** The goal being studied: goals the tutor suggests are started from it. */
  slug: string;
  onGoalStarted: () => void;
  onOpenGoal: (slug: string) => void;
  /** The tutor offered a worksheet and the learner took it up (WS5): open the form on it. Absent where this lesson's concept can't have one. */
  onWorksheet?: (offer: OfferedWorksheet) => void;
  open: boolean;
  onClose: () => void;
  /** Keep a reply in the notebook, under the question it answered. */
  onKeep?: (question: string, reply: string, about: string | null) => Promise<void>;
  quote: string | null;
  /** The quote is a problem put to the tutor from its card, not a highlighted passage. */
  quoteIsProblem?: boolean;
  onClearQuote: () => void;
  onRestoreQuote: (q: string) => void;
  /** The panel's name. */
  title?: string;
  /** What a reply costs, where it isn't a lesson tutor's. */
  estimate?: Estimate | null;
  /** Goals it suggests are started here, not from the goal being studied (the advisor's): the goals already there, and how one is started. */
  goalsFrom?: { started: { title: string; slug: string }[]; start: (g: { title: string; why: string }) => Promise<unknown> };
  /** The conversation is kept: Start over clears it. */
  onClear?: () => Promise<void>;
  /** A question can be sent (false: no model to answer it). */
  canAsk?: boolean;
  /** The conversation as saved, read again after a Stop (null: can't tell); absent where the conversation isn't kept. */
  reread?: () => Promise<TutorMessage[] | null>;
  /** The line under a reply that changed the lesson (LC1): what it did, Undo and Versions. */
  renderChange?: (change: LessonChangeMade) => ReactNode;
  /** A reply to show, by a sketch it drew (the lesson's Sketchbook, SK13): scrolled to and focused; `seq` asks again. */
  reveal?: (SketchReply & { seq: number }) | null;
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // A new highlight: the question box is where the learner types next, also when the drawer was already open.
  useEffect(() => {
    if (quote && open) inputRef.current?.focus();
  }, [quote, open]);
  const costs = useActionEstimates();
  const own = useStartedGoals(goalsFrom ? "" : slug);
  const started = goalsFrom?.started ?? own.started;
  const [messages, setMessages] = useState(initial);
  const [question, setQuestion] = useState("");
  /** A formula is being written in the question box's editor. */
  const [writing, setWriting] = useState(false);
  const [graded, setGraded] = useState(false);
  const [checking, setChecking] = useState(false);
  /** The reply's words are in and the change it asked for is being made (LC1). */
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const replyStop = useReplyStop(() => inputRef.current?.focus());
  const [error, setError] = useState<string | null>(null);
  // Replies kept in the notebook, by their place in the conversation.
  const [kept, setKept] = useState<Set<number>>(new Set());
  async function keep(i: number) {
    const reply = messages[i];
    const asked = messages[i - 1];
    if (!reply?.text || !onKeep) return;
    setKept((k) => new Set(k).add(i));
    try {
      const q = asked?.role === "user" ? quoted(asked.text) : { rest: "", quote: null };
      // What was shown is what is kept: the goal lines became buttons and the artwork lines pictures, and aren't part of the note.
      await onKeep(q.rest, replyParts(reply.text).rest || reply.text, q.quote);
    } catch (e) {
      setKept((k) => {
        const next = new Set(k);
        next.delete(i);
        return next;
      });
      setError(`Couldn't keep it in your notebook: ${(e as Error).message}`);
    }
  }
  const endRef = useRef<HTMLDivElement | null>(null);
  // A block body: newer browsers return a Promise from scrollIntoView, and an effect must return
  // nothing or a cleanup function (React crashes on anything else).
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, open]);
  // After the scroll to the end: a reply asked for from the Sketchbook is shown instead.
  const logRef = useRef<HTMLDivElement | null>(null);
  /** The last reveal shown: the tutor opened again later stays at the end. */
  const revealed = useRef(0);
  useEffect(() => {
    if (!open || !reveal || reveal.seq === revealed.current) return;
    revealed.current = reveal.seq;
    showReply(logRef.current, replyWithSketch(messages, reveal));
    // (Only when asked: not each time the conversation changes.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, open]);

  async function ask() {
    // With a highlighted passage, an empty box means "explain this".
    const aboutGraph = isGraphBlock(quote) && !quoteIsProblem;
    const q = question.trim() || (quote ? askedOf(quoteIsProblem, aboutGraph) : "");
    const aboutProblem = !!quote && quoteIsProblem;
    if (!q) return;
    const about = quote;
    const typed = question;
    onClearQuote();
    setQuestion("");
    setBusy(true);
    setError(null);
    const before = withoutStopped(messages);
    const signal = replyStop.begin();
    const shown = about ? `${q}\n\n${about.split("\n").map((l) => `> ${l}`).join("\n")}` : q;
    const base = [...before, { role: "user" as const, text: shown, ts: "" }];
    setMessages([...base, { role: "assistant", text: "", ts: "" }]);
    let text = "";
    try {
      const change = await send(
        q,
        (d) => {
          setChecking(false);
          text += d;
          setMessages([...base, { role: "assistant", text, ts: "" }]);
        },
        { graded, onChecking: () => setChecking(true), onChanging: () => setChanging(true), signal, quote: about, problem: aboutProblem, graph: aboutGraph, history: before },
      );
      if (change) setMessages([...base, { role: "assistant", text, ts: "", change }]);
    } catch (e) {
      if (signal.aborted) {
        showStopped(base, before.length);
        return;
      }
      setError((e as Error).message);
      setMessages(before);
      // The reply that failed is gone, and with it anything said about keeping it.
      setKept((k) => new Set([...k].filter((n) => n < before.length)));
      // Nothing was sent: put the question and the passage back.
      setQuestion(typed);
      if (about) onRestoreQuote(about);
    } finally {
      replyStop.finish(signal);
      setBusy(false);
      setChecking(false);
      setChanging(false);
    }
  }

  /**
   * Stopped: the question stays, marked where its reply would be. What had come of the reply isn't kept: it was never
   * finished (nor, about graded work, checked), and the tutor saves nothing of a stopped turn. A Stop that came just
   * after the tutor kept the turn is found by reading the conversation again: the turn then shows as kept.
   */
  function showStopped(base: TutorMessage[], savedBefore: number) {
    const stopped: TutorMessage = { role: "assistant", text: "", ts: "", stopped: true };
    setMessages([...base, stopped]);
    if (!reread) return;
    void reread()
      .catch(() => null)
      .then((saved) => {
        if (!keptAfterStop(savedBefore, saved)) return;
        // (Only while the stopped turn is still the last: a question asked meanwhile has moved on.)
        setMessages((now) => (now.at(-1) === stopped ? saved : now));
      });
  }

  const placeholder = quote ? (quoteIsProblem ? "Where are you stuck? (or just send, for a way to start)" : "What do you want to know about it? (or just send)") : "Ask a question…";
  // Enter sends (not while a key is held down: the Enter that put a formula into the box is not also a Send).
  const sendOnEnter = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (stopOnEscape(e, busy, () => replyStop.stop())) return;
    if (e.key === "Enter" && !e.shiftKey && !e.repeat && !busy && !writing) {
      e.preventDefault();
      if (canAsk) void ask();
    }
  };
  // A formula still being written isn't in the question yet: it is put in, or cancelled, before the question goes.
  // While the tutor answers, Stop takes Send's place.
  const sendButton = (
    <SendOrStop busy={busy} onStop={() => replyStop.stop()} className="btn small">
      <button type="button" className="btn small" disabled={!canAsk || writing || (!question.trim() && !quote)} {...(writing ? { title: "Insert the formula into your question first, or cancel it" } : {})} onClick={() => void ask()}>
        Send
      </button>
    </SendOrStop>
  );
  if (!open) return null;
  return (
    <aside className="tutor" aria-label={title}>
      <div className="head-row">
        <h2>{title}</h2>
        {/* (Not while a reply is coming: it would bring the conversation back.) */}
        {onClear && messages.length > 0 && !busy && (
          <ConfirmButton className="link tutor-clear" ask="Clear this conversation? Goals you started stay." yes="Clear it" onConfirm={() => void onClear().then(() => setMessages([]), (e: Error) => setError(e.message))}>
            Start over
          </ConfirmButton>
        )}
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="tutor-log" ref={logRef}>
        {messages.length === 0 && <p className="hint">{intro}</p>}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`} data-message={i}>
            {m.text ? (
              m.role === "user" && quoted(m.text).quote ? (
                <>
                  <MathText text={quoted(m.text).rest} />
                  <blockquote className="asked-about"><MathText text={quoted(m.text).quote!} /></blockquote>
                </>
              ) : (
                <>
                  <MathText text={m.role === "assistant" ? replyParts(m.text, busy && i === messages.length - 1).rest : m.text} movable={m.role === "assistant"} />
                  {/* Works of art the tutor named are looked up and shown (D89), once the reply has finished: a name half written would be looked up as it is. */}
                  {m.role === "assistant" && !(busy && i === messages.length - 1) && <TutorArtworks works={replyParts(m.text).works} />}
                  {/* Goals the tutor suggested, once the reply has finished: each can be started as a goal of its own (D67). */}
                  {m.role === "assistant" && !(busy && i === messages.length - 1) && (
                    <SuggestedGoals
                      fromSlug={slug}
                      goals={replyParts(m.text).goals}
                      started={started}
                      onStarted={(now) => {
                        own.setStarted(now);
                        onGoalStarted();
                      }}
                      onOpenGoal={onOpenGoal}
                      {...(goalsFrom ? { start: async (g: { title: string; why: string }) => (await goalsFrom.start(g), []) } : {})}
                    />
                  )}
                  {/* A worksheet the tutor offered (WS5): the button opens the form on it, where the cost is shown before anything is made. */}
                  {m.role === "assistant" && onWorksheet && !(busy && i === messages.length - 1) && replyParts(m.text).sheet && (
                    <ul className="tutor-goals" aria-label="Worksheet">
                      <li>
                        <span>
                          <strong>{replyParts(m.text).sheet!.title || "Worksheet"}</strong>
                          <span className="hint">{replyParts(m.text).sheet!.count} problems on “{concept}”, each checked before you see it.</span>
                        </span>
                        <button type="button" className="btn small" onClick={() => onWorksheet(replyParts(m.text).sheet!)}>Make worksheet…</button>
                      </li>
                    </ul>
                  )}
                  {/* The change this reply asked for, being made, then what it did (LC1). */}
                  {m.role === "assistant" && changing && busy && i === messages.length - 1 && <p className="hint muted thinking" role="status">Making the change</p>}
                  {m.role === "assistant" && m.change && renderChange?.(m.change)}
                  {/* Only a reply that has finished: one still being written would be kept as a fragment. */}
                  {m.role === "assistant" && onKeep && i > 0 && !(busy && i === messages.length - 1) && (
                    <button type="button" className="link keep-reply" disabled={kept.has(i)} onClick={() => void keep(i)}>
                      {kept.has(i) ? "Kept in your notebook" : "Keep in notebook"}
                    </button>
                  )}
                </>
              )
            ) : (
              <NoReplyYet stopped={!!m.stopped} checking={checking} />
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <StopStatus stopped={!!messages.at(-1)?.stopped} />
      {error && <p className="error-text">{error}</p>}
      {quote && (
        <div className="asking-about">
          <div className="asking-about-head">
            <span className="hint">Asking about</span>
            <button type="button" className="icon-btn small" aria-label="Remove" title="Don't ask about this" onClick={onClearQuote}>×</button>
          </div>
          {/* Read as it is on the page, formulas drawn; a long one scrolls in its box. */}
          <blockquote className="asked-about"><MathText text={quote} /></blockquote>
        </div>
      )}
      {formulas ? (
        // A math or science chat: the box, then the formula tools, the cost and Send in one row under it.
        <div className="tutor-input with-formulas">
          <WorkedAnswer
            compact
            rows={2}
            max={QUESTION_MAX}
            value={question}
            onChange={setQuestion}
            boxRef={inputRef}
            label="Your question"
            placeholder={placeholder}
            onKeyDown={sendOnEnter}
            onWriting={setWriting}
            beside={
              <>
                <ActionCost estimate={estimate !== undefined ? estimate : costs?.tutor} per="a reply" />
                {sendButton}
              </>
            }
          />
        </div>
      ) : (
        // The same composer without the formula tools: the box, then the cost and Send under it at the end.
        <div className="tutor-input">
          <textarea rows={2} ref={inputRef} value={question} maxLength={QUESTION_MAX} placeholder={placeholder} onChange={(e) => setQuestion(e.target.value)} onKeyDown={sendOnEnter} />
          <div className="composer-row">
            <div className="composer-send">
              <ActionCost estimate={estimate !== undefined ? estimate : costs?.tutor} per="a reply" />
              {sendButton}
            </div>
          </div>
        </div>
      )}
      {gradedOption && <label className="check graded-switch">
        <input type="checkbox" checked={graded} onChange={(e) => setGraded(e.target.checked)} />
        <span>
          This is for graded work <em>— the tutor gives feedback and guiding questions, never the answer; noted in your journal</em>
        </span>
      </label>}
    </aside>
  );
}
