import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Estimate, LessonChangeMade, SessionView, TurnEnd, TutorTurnView } from "./api.ts";
import type { OnDelta } from "./api/http.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { fencedBlocks } from "@openmente/sketch/fences";
import { isGraphBlock } from "./graphSaved.ts";
import { ActionCost, useActionEstimates, MoreWith } from "./CostEstimate.tsx";
import { ModelChoice } from "./ModelChoice.tsx";
import { keptAfterStop, SendOrStop, stopOnEscape, StoppedNote, StopStatus, useReplyStop } from "./StopReply.tsx";
import { MathText } from "./MathText.tsx";
import { replyParts, type OfferedWorksheet } from "./suggested.ts";
import { SuggestedGoals, useStartedGoals } from "./SuggestedGoals.tsx";
import { TutorArtworks } from "./TutorArtworks.tsx";
import { TurnFailed, WAITING_TEXT } from "./TurnFailed.tsx";
import { ToLatest, useLatestMessage } from "./chatScroll.tsx";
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
  onDelta: OnDelta,
  opts: { graded: boolean; /** The quote is a problem being worked on. */ problem: boolean; /** The quote is a graph from the Graph tab (GC6). */ graph: boolean; quote: string | null; /** The conversation before this question. */ history: TutorMessage[] } & TurnShowing,
) => Promise<LessonChangeMade | void>;

/** What a turn tells the panel while it is written, and its Stop. */
export interface TurnShowing {
  onChecking: () => void;
  /** The lesson's tutor is making a change it wrote (LC1). */
  onChanging: () => void;
  /** The tutor is still on an earlier request: this one waits for it (JB1). */
  onQueued: () => void;
  /** Stops the reply (Stop pressed). */
  signal: AbortSignal;
}

/**
 * The turns of a kept conversation as the gateway runs them (JB1): the one under way, or the last when it failed, and
 * a way to follow one to its end. The panel follows a turn that was left running, and says how one failed.
 */
export interface TutorRejoin {
  current: () => Promise<TutorTurnView | null>;
  follow: (turnId: number, onDelta: OnDelta, opts: TurnShowing) => Promise<{ end: TurnEnd; change?: LessonChangeMade }>;
}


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

/** Where a reply not yet shown is: still being written or checked, waiting for the last request (JB1), or stopped. */
function NoReplyYet({ stopped, checking, queued }: { stopped: boolean; checking: boolean; queued: boolean }) {
  if (stopped) return <StoppedNote />;
  if (queued) return <span className="muted thinking">{WAITING_TEXT}</span>;
  return <span className="muted thinking">{checking ? "Checking the reply" : "Thinking"}</span>;
}

/** A question as the conversation shows it: with the passage it is about after it, as quoted lines. */
function shownQuestion(question: string, about: string | null): string {
  if (!about) return question;
  return `${question}\n\n${about.split("\n").map((l) => `> ${l}`).join("\n")}`;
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

/** Whether a message is a reply holding this very sketch or figure (FE4), whole (not one that only starts with it). */
function drewExactly(m: TutorMessage, block: string): boolean {
  if (m.role !== "assistant") return false;
  const drawn = [...fencedBlocks(m.text, "sketch"), ...fencedBlocks(m.text, "figure")];
  return drawn.some((written) => written.body.trim() === block);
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
  most,
  mostWith,
  goalsFrom,
  onClear,
  onArchive,
  earlier,
  canAsk = true,
  reread,
  renderChange,
  reveal = null,
  rejoin,
  askNow = null,
  onOpenQuote,
  showModel = false,
  lookAgain = 0,
  elsewhere = [],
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
  /** What a reply costs at its most (FX7), and what makes it cost so ("a drawing" unless said). */
  most?: Estimate | null | undefined;
  mostWith?: string;
  /** Goals it suggests are started here, not from the goal being studied (the advisor's): the goals already there, and how one is started. */
  goalsFrom?: { started: { title: string; slug: string }[]; start: (g: { title: string; why: string }) => Promise<unknown> };
  /** The conversation is kept: Start over clears it. */
  onClear?: () => Promise<void>;
  /** The conversation can be put away, and a new one begun (the advisor's, AR2). */
  onArchive?: () => Promise<void>;
  /** The conversations put away: how many, and the list, shown in the place of this one. */
  earlier?: { count: number; list: (at: { busy: boolean; onContinued: (messages: TutorMessage[]) => void; onClose: () => void }) => ReactNode };
  /** A question can be sent (false: no model to answer it). */
  canAsk?: boolean;
  /** The conversation as saved, read again after a Stop (null: can't tell); absent where the conversation isn't kept. */
  reread?: () => Promise<TutorMessage[] | null>;
  /** The line under a reply that changed the lesson (LC1): what it did, Undo and Versions. */
  renderChange?: (change: LessonChangeMade) => ReactNode;
  /** A reply to show, by a sketch it drew (the lesson's Sketchbook, SK13): scrolled to and focused; `seq` asks again. */
  reveal?: (SketchReply & { seq: number }) | null;
  /** The conversation's turns as the gateway runs them (JB1), where it keeps them: followed back to, and failures said. */
  rejoin?: TutorRejoin;
  /** Ask about the quote at once, with this question (a reading's Explain simply, RL1a); `seq` asks again. */
  askNow?: { question: string; seq: number } | null;
  /** A numbered quote from the lesson's reading, in a reply: opens the reading at its words (RL1b). */
  onOpenQuote?: (sourceId: number, quote: string) => void;
  /** The tutor's model by Send, changed there (MI2). */
  showModel?: boolean;
  /** A turn was asked elsewhere (the phone, PT1): when this changes, the one under way is followed, or the conversation read again. */
  lookAgain?: number;
  /** Turns asked elsewhere of a tutor whose conversation is the page's (PT1b, from the phone): added to it as they come. */
  elsewhere?: TutorMessage[];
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
  /** The conversation as last shown: a turn followed after another (JB1) starts from it. */
  const shownMessages = useRef(messages);
  shownMessages.current = messages;
  const [question, setQuestion] = useState("");
  /** A formula is being written in the question box's editor. */
  const [writing, setWriting] = useState(false);
  const [graded, setGraded] = useState(false);
  const [checking, setChecking] = useState(false);
  /** The reply's words are in and the change it asked for is being made (LC1). */
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The question waits for the tutor's last request to finish (JB1). */
  const [queued, setQueued] = useState(false);
  /** The last turn failed: what it was, why, and what it spent (JB1). */
  const [failed, setFailed] = useState<TutorTurnView | null>(null);
  const replyStop = useReplyStop(() => inputRef.current?.focus());
  const [error, setError] = useState<string | null>(null);
  const [showsEarlier, setShowsEarlier] = useState(false);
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
      // Its numbers keep their quotes from the reading (RL1b), each on a line after the reply.
      const parts = replyParts(reply.text);
      const quotes = (parts.cited?.quotes ?? []).map((c) => `[${c.n}] “${c.quote}”`);
      await onKeep(q.rest, [parts.rest || reply.text, ...quotes].join("\n\n"), q.quote);
    } catch (e) {
      setKept((k) => {
        const next = new Set(k);
        next.delete(i);
        return next;
      });
      setError(`Couldn't keep it in your notebook: ${(e as Error).message}`);
    }
  }
  // Opened on the latest message, and kept there while the learner is (an arrow back when they scrolled up).
  // After it: a reply asked for from the Sketchbook is shown instead.
  const logRef = useRef<HTMLDivElement | null>(null);
  const latest = useLatestMessage(logRef, messages, messages.filter((m) => m.role === "user").length, open && !showsEarlier);
  /** The last reveal shown: the tutor opened again later stays at the end. */
  const revealed = useRef(0);
  useEffect(() => {
    if (!open || !reveal || reveal.seq === revealed.current) return;
    revealed.current = reveal.seq;
    showReply(logRef.current, replyWithSketch(messages, reveal));
    // (Only when asked: not each time the conversation changes.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, open]);

  async function ask(asked?: string) {
    // With a highlighted passage, an empty box means "explain this".
    const aboutGraph = isGraphBlock(quote) && !quoteIsProblem;
    const q = asked ?? (question.trim() || (quote ? askedOf(quoteIsProblem, aboutGraph) : ""));
    const aboutProblem = !!quote && quoteIsProblem;
    if (!q) return;
    const about = quote;
    const typed = question;
    onClearQuote();
    setQuestion("");
    const before = withoutStopped(messages);
    const ended = await showTurn(before, shownQuestion(q, about), (onDelta, showing) => send(q, onDelta, { graded, quote: about, problem: aboutProblem, graph: aboutGraph, history: before, ...showing }));
    if (ended !== "failed") return;
    // Nothing was kept: put the question and the passage back.
    setQuestion(typed);
    if (about) onRestoreQuote(about);
  }

  /** A question asked from outside the box (RL1a's Explain simply): sent once its quote is in. */
  const askedNow = useRef(0);
  useEffect(() => {
    if (!askNow || askNow.seq === askedNow.current || !quote) return;
    askedNow.current = askNow.seq;
    // Asked while a reply is coming: left in the box, quoted, for the learner to send, never sent later by itself.
    if (busy) return setQuestion(askNow.question);
    void ask(askNow.question);
    // (Only when asked, once the quote it is about is in.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askNow, quote]);

  /**
   * A turn left running (JB1), followed when the panel is back: its question, its reply as it comes (what had come
   * first, then the rest), then the conversation as kept.
   */
  async function followBack(turn: TutorTurnView) {
    if (!rejoin) return;
    if (turn.changing) setChanging(true);
    const ended = await showTurn(withoutStopped(shownMessages.current), shownQuestion(turn.asked, turn.quote), async (onDelta, showing) => {
      const { end, change } = await rejoin.follow(turn.id, onDelta, showing);
      if (end.ended === "error") throw new Error(end.message);
      if (end.ended === "stopped") throw new Error("The reply was stopped.");
      return change;
    });
    if (ended === "done" && reread) {
      // As kept: it may have ended before the panel listened.
      const saved = await reread().catch(() => null);
      if (saved) setMessages(saved);
    }
    // One that waited behind it (another window's) is followed next.
    const next = await rejoin.current().catch(() => null);
    if (next && next.id !== turn.id) takeTurnBack(next);
  }

  /** Back to a turn (JB1): one that failed is said; one under way is followed. */
  function takeTurnBack(turn: TutorTurnView) {
    if (turn.state === "failed") setFailed(turn);
    else void followBack(turn);
  }

  // Turns asked elsewhere, of a conversation not kept (PT1b): added once this panel's own turn, if any, has ended.
  const addedFrom = useRef(0);
  useEffect(() => {
    if (busy || elsewhere.length <= addedFrom.current) return;
    const added = elsewhere.slice(addedFrom.current);
    addedFrom.current = elsewhere.length;
    setMessages((m) => [...m, ...added]);
  }, [elsewhere, busy]);

  // A turn asked elsewhere (PT1): followed once this panel's own turn, if any, has ended.
  const lookedFor = useRef(lookAgain);
  useEffect(() => {
    if (!rejoin || busy || lookAgain === lookedFor.current) return;
    lookedFor.current = lookAgain;
    void rejoin
      .current()
      .catch(() => null)
      .then(async (turn) => {
        if (turn) return takeTurnBack(turn);
        // It ended before it was looked for: as kept.
        const saved = await reread?.().catch(() => null);
        if (saved) setMessages(saved);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookAgain, busy]);

  // Back to a conversation whose turn is still under way, or failed (JB1): it is followed, or said.
  useEffect(() => {
    if (!rejoin) return;
    let live = true;
    void rejoin
      .current()
      .catch(() => null)
      .then((turn) => {
        if (!live || !turn) return;
        takeTurnBack(turn);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** One turn, shown as it comes: "done", "stopped" (the question stays, marked) or "failed" (taken out, and said). */
  async function showTurn(before: TutorMessage[], shown: string, run: (onDelta: OnDelta, showing: TurnShowing) => Promise<LessonChangeMade | void>): Promise<"done" | "stopped" | "failed"> {
    setBusy(true);
    setError(null);
    setFailed(null);
    const signal = replyStop.begin();
    const base = [...before, { role: "user" as const, text: shown, ts: "" }];
    setMessages([...base, { role: "assistant", text: "", ts: "" }]);
    let text = "";
    const onDelta: OnDelta = (d, replace) => {
      setChecking(false);
      setQueued(false);
      text = replace ? d : text + d;
      setMessages([...base, { role: "assistant", text, ts: "" }]);
    };
    try {
      const onChanging = () => {
        setQueued(false);
        setChanging(true);
      };
      const change = await run(onDelta, { onChecking: () => setChecking(true), onChanging, onQueued: () => setQueued(true), signal });
      if (change) setMessages([...base, { role: "assistant", text, ts: "", change }]);
      return "done";
    } catch (e) {
      if (signal.aborted) {
        showStopped(base, before.length);
        return "stopped";
      }
      showFailure((e as Error).message);
      setMessages(before);
      // The reply that failed is gone, and with it anything said about keeping it.
      setKept((k) => new Set([...k].filter((n) => n < before.length)));
      return "failed";
    } finally {
      replyStop.finish(signal);
      setBusy(false);
      setChecking(false);
      setChanging(false);
      setQueued(false);
    }
  }

  /** A turn failed: said with what it spent, where the gateway kept it (JB1); else as the error. */
  function showFailure(message: string) {
    if (!rejoin) {
      setError(message);
      return;
    }
    void rejoin
      .current()
      .catch(() => null)
      .then((turn) => {
        if (turn?.state === "failed") setFailed(turn);
        else setError(message);
      });
  }

  /** Ask it again (JB1): the question that failed goes back in the box, with its passage, its cost shown by Send. */
  function askAgain(turn: TutorTurnView) {
    setFailed(null);
    setQuestion(turn.asked);
    if (turn.quote) onRestoreQuote(turn.quote);
    inputRef.current?.focus();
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
  // A formula still being written isn't in the question yet: it is put in, or canceled, before the question goes.
  // While the tutor answers, Stop takes Send's place.
  const sendButton = (
    <SendOrStop busy={busy} onStop={() => replyStop.stop()} className="btn small">
      <button type="button" className="btn small" disabled={!canAsk || writing || (!question.trim() && !quote)} {...(writing ? { title: "Insert the formula into your question first, or cancel it" } : {})} onClick={() => void ask()}>
        Send
      </button>
    </SendOrStop>
  );
  /** Another conversation, or none, in the place of this one. */
  const startWith = (now: TutorMessage[]) => {
    setMessages(now);
    setFailed(null);
    setError(null);
    setKept(new Set());
  };
  if (!open) return null;
  if (earlier && showsEarlier) {
    return (
      <aside className="tutor" aria-label={title}>
        <div className="head-row">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        {earlier.list({ busy, onContinued: startWith, onClose: () => setShowsEarlier(false) })}
      </aside>
    );
  }
  return (
    <aside className="tutor" aria-label={title}>
      <div className="head-row">
        <h2>{title}</h2>
        {/* (Not while a reply is coming: it would bring the conversation back.) */}
        {onArchive && messages.length > 0 && !busy && (
          <button type="button" className="link tutor-clear" title="Keep this conversation and begin a new one" onClick={() => void onArchive().then(() => startWith([]), (e: Error) => setError(e.message))}>
            Archive
          </button>
        )}
        {onClear && messages.length > 0 && !busy && (
          <ConfirmButton className="link tutor-clear" ask={onArchive ? "Delete this conversation? Archive keeps it. Goals you started stay." : "Clear this conversation? Goals you started stay."} yes={onArchive ? "Delete it" : "Clear it"} onConfirm={() => void onClear().then(() => { setMessages([]); setFailed(null); }, (e: Error) => setError(e.message))}>
            Start over
          </ConfirmButton>
        )}
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
      </div>
      {earlier && earlier.count > 0 && <button type="button" className="link earlier-open" onClick={() => setShowsEarlier(true)}>Earlier conversations ({earlier.count})</button>}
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
                  <MathText text={m.role === "assistant" ? replyParts(m.text, busy && i === messages.length - 1).rest : m.text} movable={m.role === "assistant"} live={m.role === "assistant" && busy && i === messages.length - 1} />
                  {/* Works of art the tutor named are looked up and shown (D89), once the reply has finished: a name half written would be looked up as it is. */}
                  {m.role === "assistant" && !(busy && i === messages.length - 1) && <TutorArtworks works={replyParts(m.text).works} />}
                  {/* The reply's quotes from the reading, each checked against its copy: opens the reading at them (RL1b). */}
                  {m.role === "assistant" && onOpenQuote && !(busy && i === messages.length - 1) && replyParts(m.text).cited && (
                    <ol className="tutor-sources" aria-label="From the reading">
                      {replyParts(m.text).cited!.quotes.map((q) => (
                        <li key={q.n}>
                          <button type="button" title={`“${q.quote}”`} onClick={() => onOpenQuote(replyParts(m.text).cited!.sourceId, q.quote)}>
                            <span className="cite" aria-hidden="true">{q.n}</span>
                            <span>“{q.quote}”</span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  )}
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
              <NoReplyYet stopped={!!m.stopped} checking={checking} queued={queued} />
            )}
          </div>
        ))}
        <ToLatest away={latest.away} onClick={latest.toLatest} />
      </div>
      <StopStatus stopped={!!messages.at(-1)?.stopped} />
      {error && <p className="error-text">{error}</p>}
      {failed && !busy && <TurnFailed turn={failed} onAgain={() => askAgain(failed)} />}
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
      <div className="tutor-input">
        {formulas ? (
          // A math or science chat: the formula tools in the box too, at its start.
          <WorkedAnswer
            compact
            rows={1}
            max={QUESTION_MAX}
            value={question}
            onChange={setQuestion}
            boxRef={inputRef}
            label="Your question"
            placeholder={placeholder}
            onKeyDown={sendOnEnter}
            onWriting={setWriting}
            beside={sendButton}
          />
        ) : (
          <div className="chat-box" onClick={(e) => e.target === e.currentTarget && inputRef.current?.focus()}>
            <textarea rows={1} ref={inputRef} value={question} maxLength={QUESTION_MAX} placeholder={placeholder} aria-label="Your question" onChange={(e) => setQuestion(e.target.value)} onKeyDown={sendOnEnter} />
            {sendButton}
          </div>
        )}
        <div className="tutor-ask-row tutor-foot">
          <span>
            <ActionCost estimate={estimate !== undefined ? estimate : costs?.tutor} per="a reply" />
            {(estimate !== undefined ? estimate : costs?.tutor) && <MoreWith most={most !== undefined ? most : costs?.tutorMore} {...(mostWith ? { what: mostWith } : {})} />}
          </span>
          {showModel && <ModelChoice role="tutor" compact />}
        </div>
      </div>
      {gradedOption && <label className="check graded-switch">
        <input type="checkbox" checked={graded} onChange={(e) => setGraded(e.target.checked)} />
        <span>
          This is for graded work <em>— the tutor gives feedback and guiding questions, never the answer; noted in your journal</em>
        </span>
      </label>}
    </aside>
  );
}
