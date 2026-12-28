import { pagePicture, sendsPicture } from "./PdfPages.tsx";
import { ConfirmButton } from "./Confirm.tsx";
import { EarlierConversations } from "./EarlierConversations.tsx";
import { VectorDiagram } from "./VectorDiagram.tsx";
import { parseVectors } from "./vectors.ts";
import { TutorArtworks } from "./TutorArtworks.tsx";
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { ChangeOffer, ConversationChange, Estimate, HeldChange, PricedChange, SpaceAsk, SpaceMessage, SpaceView, TutorSentence, TutorTurnView } from "./api.ts";
import { CostHint, costText, modelsText, useModelsChanged, MoreWith } from "./CostEstimate.tsx";
import { ModelChoice } from "./ModelChoice.tsx";
import { CheckUnderstanding } from "./CheckUnderstanding.tsx";
import { holdsBlocks, InlineText, MathText } from "./MathText.tsx";
import { FigureStatus, ReplyFigure, type FigureStage } from "./FigureBlock.tsx";
import { ReplySketch } from "./SketchFigure.tsx";
import { keptAfterStop, SendOrStop, sendsOnEnter, stopOnEscape, submitLikeItsButton, StoppedNote, StopStatus, useReplyStop } from "./StopReply.tsx";
import { SuggestedGoals, useStartedGoals } from "./SuggestedGoals.tsx";
import { ToLatest, useLatestMessage } from "./chatScroll.tsx";
import { TurnFailed, WAITING_TEXT } from "./TurnFailed.tsx";

/** Something asked for from the document: a selected passage to ask about, or to have explained simply. */
export interface TutorRequest {
  sourceId: number;
  text: string;
  explain: boolean;
  /** Changes with each request, so the same passage can be asked about twice. */
  seq: number;
}

/** What a change to the copy is asked with. */
const CHANGE_VERBS = String.raw`keep only|only keep|drop|remove|delete|take out|get rid of|strip|clean up|fix|merge|split|join|rebuild|move|put|turn`;
/** Cleaning, with what is cleaned after it, or nothing (RT5): "clean section 2", "tidy this up", "tidy up"; not "clean energy". */
const CLEANS = String.raw`(?:clean|tidy)(?:\s+up)?(?=\s+(?:up|this|that|it|the|my|section|part|copy|text|page)\b|\s*[.!]?\s*$)`;
/** Styling asked for (MD1): "style this", "format section 2", "make the headings bigger", "make this easier to read". */
const STYLES = String.raw`(?:re)?style\b|(?:re)?format\b(?! of)|bold\b|italicize\b|emphasize\b|make\b.*\b(?:easier to read|readable|legible|bold|italic|bigger|headings?|titles?|lists?|bullets|stand out)\b`;
/** The verb at the start, after a "please" or a "can you": "drop…", "please remove…", "can you fix…". */
const LEADS_WITH_A_CHANGE = new RegExp(String.raw`^\s*(?:(?:please|kindly|now|also|and|then|can you|could you|would you|will you)[\s,]+)*(?:(?:${CHANGE_VERBS})\b|${CLEANS}|${STYLES})`, "i");
const HAS_A_CHANGE = new RegExp(String.raw`\b(?:(?:${CHANGE_VERBS})\b|${CLEANS})`, "i");
/** The copy named: "the copy", "this text", "this page", "section 3", "the sidebar", "the translation". */
const NAMES_THE_COPY = /\b(?:the|this|my) (?:copy|text|page|sidebar|translation)\b|\bsection \d+\b/i;
/** A question about the reading ("why did they remove…"), unless it asks the tutor to do something ("how could you…"). */
const ASKS_ABOUT = /^\s*(?:why|what|how|when|who)\b/i;
const ASKS_THE_TUTOR = /\b(?:can|could) you\b/i;

/**
 * A question that may ask for the copy to be changed (RT3): "keep only the English", "drop the sidebar", "can you fix the
 * broken table in section 3". The tutor decides whether it does (RT6); such a question's cost also counts the change,
 * which is made at once only when that cost was shown.
 */
export function asksForChange(question: string): boolean {
  if (ASKS_ABOUT.test(question) && !ASKS_THE_TUTOR.test(question)) return false;
  if (LEADS_WITH_A_CHANGE.test(question)) return true;
  return NAMES_THE_COPY.test(question) && HAS_A_CHANGE.test(question);
}

/**
 * What a question that may change the copy costs (RT6, RT8): the tutor's turn and the change's call, at both ends (the
 * change as it usually is, a rule or a few edits, to a reply that writes the copy again). Null when either can't be
 * priced or counted.
 */
export function withChange(question: Estimate | null, change: Estimate | null): Estimate | null {
  if (!question || !change) return null;
  const costUsd: [number, number] | null = question.costUsd && change.costUsd ? [question.costUsd[0] + change.costUsd[0], question.costUsd[1] + change.costUsd[1]] : null;
  return {
    tokens: [question.tokens[0] + change.tokens[0], question.tokens[1] + change.tokens[1]],
    costUsd,
    unpriced: [...new Set([...question.unpriced, ...change.unpriced])],
    free: [...new Set([...question.free, ...change.free])],
    calibrated: question.calibrated && change.calibrated,
    models: { ...change.models, ...question.models },
  };
}

/** The id of a reply's element in the conversation: the Sketchbook goes to the reply a sketch was drawn in (SK10). */
export function replyElementId(messageId: number): string {
  return `space-reply-${messageId}`;
}

/** A reply's text as a note keeps it: its sentences, each quote after its sentence, then the sketch (SK2) or figure (FE4) it drew as its block. */
export function keptText(reply: SpaceMessage): string {
  const sentences = (reply.sentences ?? []).map((s) => (s.quote ? `${s.text}\n\n“${s.quote}” (${s.title}${s.where ? `, ${s.where}` : ""})` : s.text));
  if (reply.sketch) sentences.push("```sketch\n" + reply.sketch + "\n```");
  if (reply.figure) sentences.push("```figure\n" + reply.figure + "\n```");
  return sentences.join("\n\n");
}

/** The document's words behind a reply, each once, in the order they are first used: what the numbers in the text count. */
const citedIn = (sentences: TutorSentence[]) => sentences.filter((s) => s.quote && s.sourceId !== null).filter((s, k, all) => all.findIndex((x) => x.quote === s.quote) === k);

/**
 * A reply as prose. A sentence that comes from the document ends with a small number: press it to
 * open the document at those words. `live`: the reply is still being written, and each sentence
 * fades in as it arrives.
 */
function Prose({ sentences, cited = citedIn(sentences), live = false, onRead }: { sentences: TutorSentence[]; /** The reply's quotes, when these are only some of its sentences: the numbers count across the whole reply. */ cited?: TutorSentence[]; live?: boolean; onRead: (sourceId: number, passage?: string) => void }) {
  const numberOf = (quote: string) => cited.findIndex((c) => c.quote === quote) + 1;
  const mark = (s: TutorSentence) =>
    s.quote && s.sourceId !== null ? (
      <button type="button" className="cite" title={`“${s.quote}”`} aria-label={`Source ${numberOf(s.quote)}: open the document at these words`} onClick={() => onRead(s.sourceId!, s.quote!)}>{numberOf(s.quote)}</button>
    ) : null;
  const own = (s: TutorSentence) => ({ className: s.quote ? "tutor-s" : "tutor-s own", ...(s.quote ? {} : { title: "The tutor's own words, not the document's" }) });
  // Sentences run together as a paragraph; one that is a table, a list or a heading is shown as one, between them.
  const runs: { block: boolean; items: { s: TutorSentence; j: number }[] }[] = [];
  sentences.forEach((s, j) => {
    const block = holdsBlocks(s.text);
    const last = runs[runs.length - 1];
    if (last && !block && !last.block) last.items.push({ s, j });
    else runs.push({ block, items: [{ s, j }] });
  });
  return (
    <div className={`tutor-prose ${live ? "live" : ""}`}>
      {runs.map((run) =>
        run.block ? (
          run.items.map(({ s, j }) => (
            <div key={j} {...own(s)}>
              <MathText text={s.text} />
              {mark(s)}
            </div>
          ))
        ) : (
          <p key={run.items[0]!.j}>
            {run.items.map(({ s, j }) => (
              <span key={j} {...own(s)}>
                {/* A sentence is one run of text: display math is shown in line, and a stray line break is a space. */}
                <InlineText text={s.text.replace(/\$\$/g, "$").replace(/\s*\n+\s*/g, " ")} />
                {mark(s)}{" "}
              </span>
            ))}
          </p>
        ),
      )}
    </div>
  );
}

/** A message of an archived conversation: what it says, where it is from, and what it drew. */
function ArchivedMessage({ message: m, onRead }: { message: SpaceMessage; onRead: (sourceId: number, passage?: string) => void }) {
  return (
    <>
      {m.quote && <blockquote>{m.quote.length > 220 ? `${m.quote.slice(0, 220)}…` : m.quote}</blockquote>}
      {m.sentences?.length ? <Prose sentences={m.sentences} onRead={onRead} /> : <InlineText text={m.text} />}
      {m.drawing && parseVectors(m.drawing) && <VectorDiagram spec={parseVectors(m.drawing)!} />}
      <ReplySketch sketch={m.sketch ?? null} lost={m.sketchLost === true} />
      <ReplyFigure figure={m.figure} />
      <TutorArtworks works={m.artworks ?? []} onRequest />
      {m.goals.length > 0 && <ul>{m.goals.map((g, i) => <li key={i}><InlineText text={g.why ? `${g.title}: ${g.why}` : g.title} /></li>)}</ul>}
      {m.document && <p className="hint">Wrote “{m.document.title}” into this space.</p>}
      {m.change?.made && <p className="hint">{m.change.undone ? "Undone: " : ""}{m.change.made.summary}</p>}
    </>
  );
}

/**
 * The tutor beside a space's document (D66, RN2): one running conversation. What it says the
 * document says carries a small number that opens the document at the words it rests on (checked against the saved copy);
 * a sentence without a quote is the tutor's own explanation. The copy open is sent whole when it is short
 * or the learner chose so (RT1, RT9); a longer one as its map and the parts asked about, picked on this computer. With them go the
 * recent turns and your open questions.
 */
export function SpaceTutor({
  slug,
  request,
  current,
  readingBlock,
  readingPage = () => null,
  ask,
  onAnswered,
  onRead,
  onKept,
  onGoalStarted,
  onOpenGoal,
  onCopyChanged,
  onDocumentCreated,
  copyEdits,
  onVersions,
  shown = true,
}: {
  slug: string;
  request: TutorRequest | null;
  /** The document open beside the tutor: a kept reply with no quote of its own is filed under it, and the tutor reads it first (RT1). */
  current: { sourceId: number; title: string; /** A scan's pages (PD2): the tutor sees the one on screen. */ scanPages: number | undefined } | null;
  /** The block of the document open at the top of the view, when the reader knows it: the tutor is told where the learner is. */
  readingBlock: () => number | null;
  /** The page of its PDF on screen (PD1), when it shows as its pages. */
  readingPage?: () => number | null;
  /** A question about the document open: its estimate, how the copy is read, and whether it is cached (RT1). */
  ask: SpaceAsk | null;
  /** A turn was answered: what the next question costs may have changed (the copy may now be cached). */
  onAnswered: () => void;
  onRead: (sourceId: number, passage?: string) => void;
  /** A reply was kept in the notebook. */
  onKept: () => void;
  /** A suggested goal was started: the list of goals has one more. */
  onGoalStarted: () => void;
  onOpenGoal: (slug: string) => void;
  /** A change asked for here was made to the document open (RT3). */
  onCopyChanged: () => void;
  /** A new document was written into this space (RT10b). */
  onDocumentCreated?: (sourceId: number) => void;
  /** Counts changes made to the copy, here or in the reader (made, or undone): what a change costs is read again. */
  copyEdits: number;
  /** Open the copy's versions (RT6), from a change made here. */
  onVersions: () => void;
  /** Whether the conversation is in view: it opens on its latest message each time it is. */
  shown?: boolean;
}) {
  const [view, setView] = useState<SpaceView | null>(null);
  const [messages, setMessages] = useState<SpaceMessage[] | null>(null);
  /** The conversations put away (AR3), and whether they are shown in the place of this one. */
  const [archived, setArchived] = useState<api.ArchivedConversation[]>([]);
  const [showsEarlier, setShowsEarlier] = useState(false);
  const [question, setQuestion] = useState("");
  /** A passage picked with "Ask the tutor", waiting for its question. */
  const [about, setAbout] = useState<{ sourceId: number; text: string } | null>(null);
  /** The turn being answered, shown while the tutor reads. */
  const [waiting, setWaiting] = useState<{ text: string; quote: string | null } | null>(null);
  /** The turn last stopped (TS1): its question stays, with no reply, until the next is asked. */
  const [stopped, setStopped] = useState<{ text: string; quote: string | null } | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const replyStop = useReplyStop(() => input.current?.focus());
  /** The reply being written: its sentences so far, each already checked against the document. */
  const [arriving, setArriving] = useState<TutorSentence[]>([]);
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  const { started, setStarted } = useStartedGoals(slug);
  const [keeping, setKeeping] = useState(false);
  /** The reply being explained back (Check my understanding). */
  const [checking, setChecking] = useState<number | null>(null);
  /** The answer whose sources are being found (RT7). */
  const [citing, setCiting] = useState<number | null>(null);
  /** Answers **Sources** found nothing for: said under each, and the button stays. */
  const [noSources, setNoSources] = useState<ReadonlySet<number>>(new Set());
  /** The reply that just finished: what follows its text (sources, goals, actions) eases in, once. */
  const [arrived, setArrived] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * What a change asked for here costs (RT3), and the words it was read for: `offer` null when it couldn't be had.
   * A question that may change the copy is only sent on an offer read for its words (see offerRead).
   */
  const [changeOffer, setChangeOffer] = useState<ReadOffer | null>(null);
  /** Counts choices of whole or parts (RT9): what a change costs is read again. */
  const [readsChosen, setReadsChosen] = useState(0);
  /** The tutor is making the change its reply carries (RT6), or one a reply offered. */
  const [changingCopy, setChangingCopy] = useState(false);
  /** The reply's figure, while it is drawn or checked (D166): a card stands where it will be. */
  const [figureStage, setFigureStage] = useState<FigureStage | null>(null);
  /** A new research document is being written or was saved (RT10b). */
  const [documentStage, setDocumentStage] = useState<"writing" | "saved" | null>(null);
  /** The turn waits for the tutor's last request to finish (JB1). */
  const [queued, setQueued] = useState(false);
  /** The last turn failed: what it was, why, and what it spent (JB1). */
  const [failed, setFailed] = useState<TutorTurnView | null>(null);
  const [undoing, setUndoing] = useState(false);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    api.getSpace(slug).then((v) => live && setView(v)).catch(() => {});
    setShowsEarlier(false);
    api
      .spaceConversations(slug)
      .then((c) => {
        if (!live) return;
        setMessages(c.messages);
        setArchived(c.archived);
      }).catch((e: Error) => live && setError(e.message));
    // A turn left running is followed to its end (JB1); one that failed is said.
    api
      .getSpaceTurn(slug)
      .then((turn) => live && turn && takeTurnBack(turn))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);
  // The tutor's model changed (MI2): who answers, and what a question costs, read again; the conversation stays.
  const models = useModelsChanged();
  useEffect(() => {
    if (!models) return;
    let live = true;
    api.getSpace(slug).then((v) => live && setView(v)).catch(() => {});
    return () => {
      live = false;
    };
  }, [models, slug]);
  // A question asking for a change: what it would cost, by what it asks of, read once typing pauses. The last one read
  // stays until then (see offerWhileTyping).
  const asked = question.trim();
  useEffect(() => {
    if (!current || !asksForChange(asked)) return setChangeOffer(null);
    let live = true;
    const sourceId = current.sourceId;
    const t = setTimeout(() => {
      // The place it was read for goes with the change, so it is made where it was priced.
      const at = readingBlock();
      api
        .getChangeOffer(sourceId, asked, at, true)
        .then((offer) => live && setChangeOffer({ asked, sourceId, at, offer }))
        .catch(() => live && setChangeOffer({ asked, sourceId, at, offer: null }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asked, current?.sourceId, copyEdits, models, readsChosen]);
  // Opened on the latest message; a new turn is followed while the learner is at the latest, with an arrow back when they scrolled up.
  const turnsSent = (messages ?? []).filter((m) => m.role === "user").length + (waiting ? 1 : 0);
  const latest = useLatestMessage(logRef, `${messages?.length ?? -1}|${!!waiting}|${arriving.length}|${changingCopy}|${figureStage ?? ""}|${documentStage ?? ""}`, turnsSent, shown && !showsEarlier);
  // Out of view: back on the conversation next time (a sketch's link opens at its reply there).
  useEffect(() => {
    if (!shown) setShowsEarlier(false);
  }, [shown]);

  /** The document open, so the tutor reads it first, and where in it the learner is, when the reader knows. */
  function readingNow(question: string): Pick<Parameters<typeof api.askSpaceTutor>[1], "reading"> {
    if (!current) return {};
    const page = readingPage();
    // Seen as a picture too when it is a scan, or the question is about what the page shows, as in a lesson (GU3b).
    const picture = page !== null && sendsPicture(question, !!current.scanPages) ? pagePicture(page) : null;
    const block = readingBlock();
    return { reading: { sourceId: current.sourceId, ...(block === null ? {} : { block }), ...(page === null ? {} : { page }), ...(picture ? { picture } : {}) } };
  }
  async function send(turn: { question?: string; selection?: { sourceId: number; text: string }; explain?: boolean; mayChange?: PricedChange }) {
    if (waiting || changingCopy) return;
    setError(null);
    setStopped(null);
    setFailed(null);
    const asking = { text: askedText(turn), quote: turn.selection?.text ?? null };
    const savedBefore = messages?.length ?? 0;
    setWaiting(asking);
    const signal = replyStop.begin();
    // What was typed and attached goes with the turn now: anything written while it's answered is for the next one.
    const typed = { question, about };
    if (!turn.explain) {
      setQuestion("");
      setAbout(null);
    }
    try {
      // The document open, so the tutor reads it first, and where in it the learner is, when the page knows.
      const added = await api.askSpaceTutor(slug, { ...turn, ...readingNow(turn.question ?? "") }, onSentence, signal, onChanging, () => setQueued(true), setFigureStage, setDocumentStage);
      onAnswered();
      setMessages((m) => [...(m ?? []), ...added]);
      setArrived(added[added.length - 1]?.id ?? null);
      if (added.some((m) => m.change?.made?.version)) onCopyChanged();
      for (const m of added) if (m.document) onDocumentCreated?.(m.document.sourceId);
    } catch (e) {
      if (signal.aborted) {
        showStopped(asking, savedBefore);
        return;
      }
      showFailure((e as Error).message);
      // Not kept: put it back, unless something newer was written meanwhile.
      if (!turn.explain) {
        setQuestion((q) => q || typed.question);
        setAbout((a) => a ?? typed.about);
      }
    } finally {
      replyStop.finish(signal);
      setWaiting(null);
      setArriving([]);
      setChangingCopy(false);
      setFigureStage(null);
      setDocumentStage(null);
      setQueued(false);
    }
  }
  /** A sentence of the reply, shown as it arrives. */
  function onSentence(s: TutorSentence) {
    setQueued(false);
    setArriving((a) => [...a, s]);
  }
  /** The change is being made: it no longer waits. */
  function onChanging() {
    setQueued(false);
    setChangingCopy(true);
  }

  /** Back to a turn (JB1): one that failed is said; one under way is followed. */
  function takeTurnBack(turn: TutorTurnView) {
    if (turn.state === "failed") setFailed(turn);
    else void followBack(turn);
  }

  /**
   * A turn left running (JB1), followed when the page is back: the question and its reply as it comes (what had come
   * first, then the rest), or "Changing your copy" for a change offered; then the conversation as kept.
   */
  async function followBack(turn: TutorTurnView) {
    const asking = { text: turn.asked, quote: turn.quote };
    if (turn.kind === "reply") setWaiting(asking);
    if (turn.changing || turn.kind === "change") setChangingCopy(true);
    const signal = replyStop.begin();
    try {
      const end = await api.followSpaceTurn(slug, turn.id, { onSentence, onChanging, onQueued: () => setQueued(true), onFigure: setFigureStage, onDocument: setDocumentStage }, signal);
      if (end.ended === "error") showFailure(end.message);
    } catch (e) {
      if (signal.aborted && turn.kind === "reply") setStopped(asking);
      if (!signal.aborted) setError((e as Error).message);
    } finally {
      replyStop.finish(signal);
      setWaiting(null);
      setArriving([]);
      setChangingCopy(false);
      setFigureStage(null);
      setDocumentStage(null);
      setQueued(false);
    }
    // As kept: the reply, with what its change did (Undo, Versions); it may have ended before the page listened.
    const saved = await api.getSpaceTutor(slug).catch(() => null);
    if (saved) {
      setMessages(saved);
      for (const m of saved) if (m.document) onDocumentCreated?.(m.document.sourceId);
    }
    onAnswered();
    if (turn.changing || turn.kind === "change") onCopyChanged();
    // One that waited behind it (another window's) is followed next.
    const next = await api.getSpaceTurn(slug).catch(() => null);
    if (next && next.id !== turn.id) takeTurnBack(next);
  }

  /** A turn failed: said with what it spent, as the gateway kept it (JB1); else as the error. */
  function showFailure(message: string) {
    void api
      .getSpaceTurn(slug)
      .catch(() => null)
      .then((turn) => {
        if (turn?.state === "failed") setFailed(turn);
        else setError(message);
      });
  }
  /**
   * Stopped: the sentences already shown go with it (nothing of a stopped turn is kept), and the question stays. A Stop
   * that came just after the tutor kept the turn is found by reading the conversation again: the turn then shows as kept.
   */
  function showStopped(asking: { text: string; quote: string | null }, savedBefore: number) {
    setStopped(asking);
    void api
      .getSpaceTutor(slug)
      .catch(() => null)
      .then((saved) => {
        if (!keptAfterStop(savedBefore, saved)) return;
        setMessages(saved);
        setStopped((s) => (s === asking ? null : s));
      });
  }
  // From the document: "Explain simply" is asked at once; "Ask the tutor" waits for the question.
  // While another turn is being answered (or with no model to ask), the passage is attached instead, so it isn't lost.
  useEffect(() => {
    if (!request) return;
    setShowsEarlier(false);
    const selection = { sourceId: request.sourceId, text: request.text };
    if (request.explain && !waiting && view?.ask) void send({ selection, explain: true });
    else {
      setAbout(selection);
      // Once the conversation is back, when the archived ones were showing.
      requestAnimationFrame(() => input.current?.focus());
    }
  }, [request?.seq]);

  /** Make the change a reply offered (RT6), its cost shown beside it. The tutor's Stop (TS1) stops it. */
  async function makeOffered(reply: SpaceMessage, priced: PricedChange) {
    if (waiting || changingCopy) return;
    setError(null);
    setChangingCopy(true);
    const signal = replyStop.begin();
    try {
      const next = await api.makeReplyChange(slug, reply.id, priced, signal);
      setMessages((all) => (all ?? []).map((x) => (x.id === next.id ? next : x)));
      if (next.change?.made?.version) onCopyChanged();
    } catch (e) {
      if (!signal.aborted) showFailure((e as Error).message);
    } finally {
      replyStop.finish(signal);
      setChangingCopy(false);
    }
  }
  /** Undo a change made here: the copy as it was before it, when it is still the copy the change left. The reply keeps that it was undone. */
  async function undoChange(reply: SpaceMessage, change: ConversationChange) {
    if (!change.made?.version) return;
    await changeHere(() => api.undoReplyChange(slug, reply.id));
  }
  /** Make what a reply's change held back (PI2), or undo it: no call, so nothing to stop. */
  const makeHeld = (reply: SpaceMessage) => changeHere(() => api.makeHeldChange(slug, reply.id));
  const undoHeld = (reply: SpaceMessage) => changeHere(() => api.undoHeldChange(slug, reply.id));
  /** Change the copy from a reply's line, one at a time: the reply comes back as it is now. */
  async function changeHere(act: () => Promise<SpaceMessage>) {
    if (undoing) return;
    setUndoing(true);
    setError(null);
    try {
      const next = await act();
      setMessages((all) => (all ?? []).map((x) => (x.id === next.id ? next : x)));
      onCopyChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUndoing(false);
    }
  }

  /** A reply as a note: titled with the question it answered, each quoted sentence with its quote and where it is from, and its sketch. */
  async function keep(reply: SpaceMessage, asked: SpaceMessage | undefined) {
    if (keeping) return;
    setKeeping(true);
    setError(null);
    try {
      const { notebook } = await api.getGoalNotebook(slug);
      const sentences = reply.sentences ?? [];
      const from = sentences.find((s) => s.sourceId !== null);
      const origin = from ? { resourceId: from.sourceId!, label: from.title ?? "" } : current ? { resourceId: current.sourceId, label: current.title } : null;
      await api.addNote(notebook.id, {
        title: (asked?.text ?? "From your tutor").slice(0, 200),
        doc: await api.noteDoc(keptText(reply)),
        ...(asked?.quote ? { quote: asked.quote.slice(0, 4000) } : {}),
        ...(origin ? { origin: { kind: "resource" as const, label: origin.label.slice(0, 200), resourceId: origin.resourceId, by: "tutor" as const } } : {}),
      });
      setKept((k) => new Set(k).add(reply.id));
      onKept();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setKeeping(false);
    }
  }
  /** **Sources** on an answer (RT7): one call; the answer comes back with its quotes, shown as numbers and sources. */
  async function findSources(reply: SpaceMessage) {
    if (citing !== null) return;
    setCiting(reply.id);
    setError(null);
    try {
      const { message: next, found } = await api.citeSpaceReply(slug, reply.id, current?.sourceId ?? null);
      setMessages((all) => (all ?? []).map((x) => (x.id === next.id ? next : x)));
      if (found === 0) setNoSources((n) => new Set(n).add(reply.id));
      onAnswered();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCiting(null);
    }
  }
  /** Another conversation in the place of this one, or none. */
  function showConversation(now: api.SpaceConversations) {
    setMessages(now.messages);
    setArchived(now.archived);
    setChecking(null);
    setStopped(null);
    setFailed(null);
    setError(null);
  }
  /** The last message on the page: another window may have changed the conversation since. */
  const lastShown = () => messages?.at(-1)?.id ?? null;
  const earlier = {
    read: (at: string) => api.archivedSpaceTutor(slug, at),
    goOn: async (at: string) => {
      showConversation(await api.unarchiveSpaceTutor(slug, at, lastShown()));
      onAnswered();
    },
    remove: async (at: string) => {
      const { archived: left } = await api.deleteArchivedSpaceTutor(slug, at);
      setArchived(left);
      return left;
    },
  };
  /** Put away, and a new one begun: nothing of it goes with the next question. */
  async function archive() {
    try {
      showConversation(await api.archiveSpaceTutor(slug, lastShown()));
      onAnswered();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function startOver() {
    try {
      showConversation({ messages: await api.clearSpaceTutor(slug, lastShown()), archived });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const who = view?.ask;
  /** What a question costs: about the document open, once known. */
  const estimate = ask?.estimate ?? who?.estimate ?? null;
  const ready = question.trim().length >= 2 || !!about;
  /** The tutor is answering, or changing the copy: Stop takes the send button's place. */
  const busy = !!waiting || changingCopy;
  // A question that may ask for a change to the copy open: its cost counts the change too, in a row above the box (RT6).
  const mayAskForChange = !!current && !current.scanPages && !about && asksForChange(asked);
  /** The row on screen: the last offer read, kept while typing so the box stays put (TI1); its cost shows once read for these words. */
  const offer = mayAskForChange ? offerWhileTyping(changeOffer?.offer ?? null, asked) : null;
  /** Read for the words written now: only then is its cost shown, and the question sent. */
  const read = offerRead(changeOffer, asked);
  /** The change is made at once only when its cost was shown with the question's, and as priced then; else it is offered. */
  const mayChange = mayAskForChange ? pricedNow(changeOffer, asked) : null;
  /** A question that may change the copy waits for its cost to be read for these words. */
  const canSend = !mayAskForChange || read.now;
  /** Read the document open whole, or in parts (RT9): what a question costs is then read again, and a change with it. */
  const chooseReads = (whole: boolean) => {
    if (!current) return;
    setChangeOffer(null);
    api
      .chooseSpaceReads(slug, current.sourceId, whole)
      .then(onAnswered)
      .catch((e: Error) => setError(e.message))
      .finally(() => setReadsChosen((n) => n + 1));
  };
  const sent = who ? sentNote(who, ask?.reads ?? "parts") : "";
  const empty = messages !== null && messages.length === 0 && !waiting && !stopped;

  if (showsEarlier) {
    return (
      <div className="panel space-tutor">
        <EarlierConversations archive={earlier} archived={archived} show={(m) => <ArchivedMessage message={m} onRead={onRead} />} busy={busy} onClose={() => setShowsEarlier(false)} />
      </div>
    );
  }
  return (
    <div className="panel space-tutor">
      {archived.length > 0 && <button type="button" className="link earlier-open" onClick={() => setShowsEarlier(true)}>Earlier conversations ({archived.length})</button>}
      {empty && (
        <div className="tutor-welcome">
          <h3>Ask about what you're reading</h3>
          <p className="muted">Select any passage to ask about it, or start here. Press Sources under an answer to see where the document says it.</p>
          {/* Not while a passage is attached or a question is half typed: a starter would replace them. */}
          {!about && !question.trim() && (
            <>
              <div className="tutor-starters">
                {STARTERS.map((q) => (
                  <button key={q} type="button" className="btn secondary small" disabled={!who} onClick={() => void send({ question: q })}>{q}</button>
                ))}
              </div>
              {estimate && <span className="hint">Each of these asks at once: <CostHint estimate={estimate} per="question" /></span>}
            </>
          )}
        </div>
      )}
      <div className="tutor-log" aria-live="polite" aria-relevant="additions" ref={logRef}>
        {messages?.map((m, i) => {
          if (m.role === "user") {
            return (
              <div key={m.id} className="bubble user">
                {m.quote && <blockquote>{m.quote.length > 220 ? `${m.quote.slice(0, 220)}…` : m.quote}</blockquote>}
                {m.text}
              </div>
            );
          }
          const sentences = m.sentences ?? [];
          const cited = citedIn(sentences);
          return (
            <div key={m.id} id={replyElementId(m.id)} className={`tutor-reply ${m.id === arrived ? "arrived" : ""}`}>
              {m.term && sentences.length > 0 ? (
                // A few selected words, explained (RN2f): a definition, then where the document uses the term.
                <div className="term-card">
                  <h3 className="term-name">{m.term}</h3>
                  {sentences.some((s) => !s.quote) && (
                    <>
                      <div className="term-label">What it is (the tutor's explanation)</div>
                      <Prose sentences={sentences.filter((s) => !s.quote)} cited={cited} onRead={onRead} />
                    </>
                  )}
                  {sentences.some((s) => s.quote) && (
                    <>
                      <div className="term-label">In this document</div>
                      <Prose sentences={sentences.filter((s) => s.quote)} cited={cited} onRead={onRead} />
                    </>
                  )}
                </div>
              ) : sentences.length > 0 ? (
                <Prose sentences={sentences} onRead={onRead} />
              ) : (
                <p className="muted">The tutor's answer couldn't be backed by the document's own words, so it isn't shown. Try asking another way.</p>
              )}
              <div className="tutor-after">
                {cited.length > 0 && (
                  <ol className="tutor-sources" aria-label="Where this comes from">
                    {cited.map((c, k) => (
                      <li key={k}>
                        <button type="button" title={`“${c.quote}”`} onClick={() => onRead(c.sourceId!, c.quote!)}>
                          <span className="cite" aria-hidden="true">{k + 1}</span>
                          {/* With quotes from several documents, a section's name alone doesn't say which. */}
                          <span>{c.where && new Set(cited.map((x) => x.sourceId)).size > 1 ? `${c.title}, ${c.where}` : (c.where ?? c.title)}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
                <TutorArtworks works={m.artworks ?? []} onRequest />
                {/* Vectors the tutor asked to have drawn (X2). */}
                {m.drawing && parseVectors(m.drawing) && <VectorDiagram spec={parseVectors(m.drawing)!} />}
                {/* A sketch the tutor drew when asked for a picture (SK2). */}
                <ReplySketch sketch={m.sketch ?? null} lost={m.sketchLost === true} />
                {/* A figure the tutor drew (FE4). */}
                <ReplyFigure figure={m.figure} />
                {m.document && (
                  <p className="hint">Wrote “{m.document.title}” into this space. <button type="button" className="link" onClick={() => onRead(m.document!.sourceId)}>Open document</button></p>
                )}
                {m.change && (
                  <ChangeResult
                    change={m.change}
                    busy={busy || undoing}
                    readsChosen={readsChosen}
                    onUndo={() => void undoChange(m, m.change!)}
                    onVersions={onVersions}
                    onMake={(priced) => void makeOffered(m, priced)}
                    onMakeHeld={() => void makeHeld(m)}
                    onUndoHeld={() => void undoHeld(m)}
                  />
                )}
                <SuggestedGoals
                  fromSlug={slug}
                  goals={m.goals}
                  started={started}
                  onStarted={(now) => {
                    setStarted(now);
                    onGoalStarted();
                  }}
                  onOpenGoal={onOpenGoal}
                />
                {sentences.length > 0 && (
                  <div className="tutor-meta">
                    {who && !current?.scanPages && <SourcesButton reply={m} estimate={ask?.sources ?? null} finding={citing === m.id} noneFound={noSources.has(m.id)} disabled={citing !== null} onFind={() => void findSources(m)} />}
                    {cited.length > 0 && !m.term && sentences.some((s) => !s.quote) && <span>Quieter sentences are the tutor's own.</span>}
                    {m.dropped > 0 && <span>{m.dropped === 1 ? "1 sentence left out: its quote isn't in the document." : `${m.dropped} sentences left out: their quotes aren't in the document.`}</span>}
                    {kept.has(m.id) ? <span role="status">Kept in your notebook ✓</span> : <button type="button" className="link" disabled={keeping} onClick={() => void keep(m, messages[i - 1])}>Keep in notebook</button>}
                    {who && checking !== m.id && (
                      <button type="button" className="link" onClick={() => setChecking(m.id)}>{m.check ? `Your explanation: ${Math.round(m.check.score * 100)}%` : "Check my understanding"}</button>
                    )}
                    {/* Ask more about a defined term: it is attached, from the document it was selected in, to the next question. */}
                    {m.term && m.termSourceId !== null && messages[i - 1]?.quote && (
                      <button type="button" className="link" onClick={() => { setAbout({ sourceId: m.termSourceId!, text: messages[i - 1]!.quote! }); input.current?.focus(); }}>Ask about it</button>
                    )}
                  </div>
                )}
                {checking === m.id && (
                  <CheckUnderstanding
                    slug={slug}
                    message={m}
                    estimate={view?.check?.estimate}
                    onChecked={(next) => {
                      setMessages((all) => (all ?? []).map((x) => (x.id === next.id ? next : x)));
                      if (next.check?.kept) onKept();
                    }}
                    onClose={() => setChecking(null)}
                  />
                )}
              </div>
            </div>
          );
        })}
        {stopped && !waiting && (
          <>
            <AskedBubble asked={stopped} />
            <div className="tutor-reply">
              <StoppedNote />
            </div>
          </>
        )}
        {waiting && (
          <>
            <AskedBubble asked={waiting} arriving />
            {/* Each sentence shows as soon as it is written and checked (RN2c); more are on the way. */}
            <div className="tutor-reply live">
              {arriving.length > 0 && <Prose sentences={arriving} live onRead={onRead} />}
              {figureStage && <FigureStatus stage={figureStage} />}
              <div className="tutor-reading" role="status">
                <span className="dots" aria-hidden="true"><i /><i /><i /></span>
                {readingStatus(arriving.length > 0, changingCopy, queued, documentStage)}
              </div>
            </div>
          </>
        )}
        {changingCopy && !waiting && (
          <div className="tutor-reading" role="status">
            <span className="dots" aria-hidden="true"><i /><i /><i /></span>
            Changing your copy
          </div>
        )}
        <ToLatest away={latest.away} onClick={latest.toLatest} />
      </div>
      <StopStatus stopped={!!stopped && !waiting} />
      {error && <p className="error-text" role="alert">{error}</p>}
      {failed && !busy && (
        <TurnFailed
          turn={failed}
          onAgain={() => {
            setFailed(null);
            setQuestion(failed.asked);
            // With the passage it asked about, when it is known where it is from.
            if (failed.quote && failed.sourceId !== null) setAbout({ sourceId: failed.sourceId, text: failed.quote });
            input.current?.focus();
          }}
        />
      )}
      {/* Above the box too: the cache's note comes and goes after a reply (TI1). */}
      {who && ask && <CopyReads ask={ask} scan={!!current?.scanPages} onChoose={current ? chooseReads : undefined} />}
      <form
        className="tutor-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy || !canSend) return;
          void send({ ...(question.trim() ? { question: question.trim() } : {}), ...(about ? { selection: about } : {}), ...(mayChange ? { mayChange } : {}) });
        }}
      >
        {about && (
          <div className="tutor-about">
            <div className="asking-about-head">
              <span className="hint">Asking about</span>
              <button type="button" className="icon-btn small" aria-label="Remove" title="Don't ask about this" onClick={() => setAbout(null)}>×</button>
            </div>
            <blockquote>{about.text.length > 200 ? `${about.text.slice(0, 200)}…` : about.text}</blockquote>
          </div>
        )}
        {/* Rows that come and go while you type sit above the box: in the side panel the box is held at the bottom,
            so they push the conversation up instead of moving the box (TI1). */}
        {offer && <ChangeCostRow question={estimate} offer={offer} read={read.now} />}
        <div className="chat-box" onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
          <textarea
            ref={input}
            rows={1}
            value={question}
            maxLength={1500}
            placeholder={about ? "Your question about this passage" : "Ask about this document"}
            aria-label="Your question for the tutor"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (stopOnEscape(e, busy, () => replyStop.stop())) return;
              if (sendsOnEnter(e)) submitLikeItsButton(e.currentTarget.form);
            }}
          />
          {/* While the tutor answers, or reads the copy for a change, Stop takes the send button's place. */}
          <SendOrStop busy={busy} onStop={() => replyStop.stop()}>
            <button type="submit" className="btn" disabled={!ready || !who || !canSend}>Ask</button>
          </SendOrStop>
        </div>
        {!empty && (
          <div className="tutor-ask-row tutor-foot">
            {/* What a question costs and where the passages go, always in sight. */}
            <span className="hint">
              {/* With a change the words may ask for, the same range as the row above: never the question's alone. */}
              {estimate && <CostHint estimate={footEstimate(estimate, offer, read.now)} per={offer ? "question with its change" : "question"} />}
              {!offer && <MoreWith most={ask?.drawing} />}
              {!offer && asksForDocument(asked) && <MoreWith most={ask?.document} what="a document" />}
              {who && ` · ${whereAnswered(who, ask?.reads ?? "parts")}`}
            </span>
            <ModelChoice role="tutor" compact />
            {messages && messages.length > 0 && !busy && <button type="button" className="link" title="Keep this conversation and begin a new one" onClick={() => void archive()}>Archive</button>}
            {messages && messages.length > 0 && <ConfirmButton className="link" ask="Delete this conversation? Archive keeps it. Replies you kept stay in your notebook." yes="Delete it" onConfirm={() => void startOver()}>Start over</ConfirmButton>}
          </div>
        )}
      </form>
      {empty && sent && <p className="hint">{sent}</p>}
      {view && !who && <p className="hint">Connect a model in Settings to ask.</p>}
    </div>
  );
}

/** Whether the learner's words ask the tutor to write a new document (RT10b). */
export function asksForDocument(question: string): boolean {
  return /\b(?:create|write|make|add|generate|draft|produce|compose|build)\b[\s\S]*\b(?:doc|document|markdown|md|guide|explainer|handout|notes|article|write-?up)\b/i.test(question);
}

/** The cost under the box: the question's, or, while its words may change the copy and the change is priced for them, the question's and the change's. */
export function footEstimate(question: Estimate, offer: ChangeOffer | null, read: boolean): Estimate {
  if (!offer || !read) return question;
  return withChange(question, offer.estimate) ?? question;
}

/**
 * The change offer to show while a question is typed: the last one read, as long as the words still ask for a change.
 * Dropped on each key until the new words were read (400 ms after typing stops), the row came and went under the
 * box, and the box moved up and down with it (TI1).
 */
export function offerWhileTyping(last: ChangeOffer | null, question: string): ChangeOffer | null {
  if (!asksForChange(question)) return null;
  return last;
}

/** What a turn asks, as the conversation shows it: the question typed, or what a passage picked from the document asks. */
function askedText(turn: { question?: string; explain?: boolean }): string {
  if (turn.question !== undefined) return turn.question;
  if (turn.explain) return "Explain this simply.";
  return "What does this mean?";
}

/** A question as it was asked, with the passage it was about. `arriving`: it was just sent. */
export function AskedBubble({ asked, arriving = false }: { asked: { text: string; quote: string | null }; arriving?: boolean }) {
  return (
    <div className={arriving ? "bubble user arriving" : "bubble user"}>
      {asked.quote && <blockquote>{asked.quote.length > 220 ? `${asked.quote.slice(0, 220)}…` : asked.quote}</blockquote>}
      {asked.text}
    </div>
  );
}

/** What a change is asked of, as a row says it: "your copy", or the section it names. */
function scopeText(offer: ChangeOffer | null): string {
  if (!offer || offer.scope === "the whole copy") return "your copy";
  return offer.scope;
}

/** An offer's cost: "≈ …" until it is read for the words written, then the cost, or that it couldn't be worked out. */
function OfferCost({ offer, read }: { offer: ChangeOffer | null; read: boolean }) {
  if (!read) return <span className="ask-cost">≈ …</span>;
  if (!offer?.estimate) return <>(The estimate couldn't be worked out.)</>;
  return <span className="ask-cost" title={modelsText(offer.estimate)}>{costText(offer.estimate)}</span>;
}

/**
 * The offer read for the words written now, if it is: `now` once an offer (or that none could be had) was read for
 * exactly these words. The row kept on screen while typing (offerWhileTyping) may be for earlier words: "clean
 * section 2" edited to "clean up this copy" mustn't send the whole copy under the section's price.
 */
export function offerRead(last: ReadOffer | null, asked: string): { now: boolean; offer: ChangeOffer | null } {
  if (!last || last.asked !== asked) return { now: false, offer: null };
  return { now: true, offer: last.offer };
}

/** A change offer as read: for which words, which copy and where in it. */
export interface ReadOffer {
  asked: string;
  sourceId: number;
  at: number | null;
  offer: ChangeOffer | null;
}

/**
 * What a change asked in these words was priced as, when its cost was read for them and shown: null when there is no
 * estimate (it couldn't be worked out, or it is too long), so the change is offered with its cost instead of made.
 */
export function pricedNow(last: ReadOffer | null, asked: string): PricedChange | null {
  if (!last || last.asked !== asked) return null;
  const offer = last.offer;
  if (!offer?.estimate || offer.tooLong) return null;
  return { sourceId: last.sourceId, at: last.at, scope: offer.scope, calls: offer.calls, copies: offer.copies };
}

/**
 * Above the box, while the question may ask for a change (RT6): what it costs with the change the tutor may make, as a
 * range, once read for these words. Too long to change at once, it says to name a section.
 */
export function ChangeCostRow({ question, offer, read }: { question: Estimate | null; offer: ChangeOffer; read: boolean }) {
  if (offer.tooLong) {
    return (
      <div className="tutor-ask-row tutor-change">
        <span className="hint">Too long to change at once; name a section.</span>
      </div>
    );
  }
  const both = withChange(question, offer.estimate);
  return (
    <div className="tutor-ask-row tutor-change">
      <span className="hint" title="If the tutor takes this as a change to your copy, it makes it at once; Undo and your copy's versions take it back.">
        May change {scopeText(offer)}, with Undo: <OfferCost offer={both ? { ...offer, estimate: both } : null} read={read} />
      </span>
    </div>
  );
}

/** Edits refused for the same reason, together: the lines in the order they came. */
export interface RefusalGroup {
  reason: string;
  lines: string[];
}

/** Refused edits grouped by their reason, in the order each reason first came: dozens refused alike are one line (RT8). */
export function groupRefused(refused: { line: string; refused: string | null }[]): RefusalGroup[] {
  const groups = new Map<string, string[]>();
  for (const o of refused) {
    const reason = o.refused ?? "";
    groups.set(reason, [...(groups.get(reason) ?? []), o.line]);
  }
  return [...groups].map(([reason, lines]) => ({ reason, lines }));
}

/** One reason edits were refused: the edit and why, or how many and why, with the edits behind a disclosure. */
function RefusedGroup({ group }: { group: RefusalGroup }) {
  if (group.lines.length === 1) return <>{group.lines[0]}: {group.reason}</>;
  return (
    <details>
      <summary>{group.lines.length} edits couldn't be made: {group.reason}</summary>
      <ul>{group.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>
    </details>
  );
}

/** What the tutor is doing while a turn is answered. */
export function readingStatus(writing: boolean, changing: boolean, queued: boolean, document: "writing" | "saved" | null = null): string {
  if (queued) return WAITING_TEXT;
  if (document === "writing") return "Writing the document";
  if (document === "saved") return "Saving the document";
  if (changing) return "Changing your copy";
  if (writing) return "Writing";
  return "Reading the document";
}

/**
 * A change to the copy under the reply that asked for it (RT6): what it did, in a line, with **Undo** and the copy's
 * **Versions**, and what was refused, folded; or, offered when its cost wasn't shown, **Make this change** with it.
 */
export function ChangeResult({ change, busy, readsChosen = 0, onUndo, onVersions, onMake, onMakeHeld, onUndoHeld }: { change: ConversationChange; busy: boolean; /** Counts choices of whole or parts (RT9): an offer's cost is read again. */ readsChosen?: number; onUndo: () => void; onVersions: () => void; onMake: (priced: PricedChange) => void; onMakeHeld: () => void; onUndoHeld: () => void }) {
  const made = change.made;
  const undone = change.undone === true;
  const held = made?.held ?? null;
  // What was held back, once made, is undone first: the change's own Undo waits for it.
  const heldStands = !!held?.madeVersion && !held.undone;
  if (change.error) return <p className="hint change-result">Your copy wasn't changed: {change.error}</p>;
  if (!made) return <OfferedChange change={change} busy={busy} readsChosen={readsChosen} onMake={onMake} />;
  return (
    <div className="change-result" role="status">
      <span>
        <strong>{undone ? `Undone: ${made.summary}` : made.summary}</strong>
        {made.version && !undone && !heldStands && <button type="button" className="link" disabled={busy} onClick={onUndo}>Undo</button>}
        {made.version && <button type="button" className="link" onClick={onVersions}>Versions</button>}
      </span>
      {made.missed && <span className="hint">{made.missed}</span>}
      {held && <HeldBack held={held} busy={busy} changedSince={undone} onMake={onMakeHeld} onUndo={onUndoHeld} />}
      {made.authorText.length > 0 && (
        <details className="hint">
          <summary>{made.authorText.length === 1 ? "Took out 1 passage of the author's own text" : `Took out ${made.authorText.length} passages of the author's own text`}</summary>
          <ul>{made.authorText.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </details>
      )}
      {made.refused.length > 0 && (
        <details className="hint">
          <summary>{made.refused.length === 1 ? "1 edit refused" : `${made.refused.length} edits refused`}</summary>
          <ul>{groupRefused(made.refused).map((group, i) => <li key={i}><RefusedGroup group={group} /></li>)}</ul>
        </details>
      )}
    </div>
  );
}

/**
 * What a change held back that the learner didn't ask for (PI2): one line, **Show** (each before and after, as plain
 * text) and **Make it**; once made, what it did with **Undo**; once the copy has changed, that it can't be made.
 */
export function HeldBack({ held, busy, changedSince, onMake, onUndo }: { held: HeldChange; busy: boolean; changedSince: boolean; onMake: () => void; onUndo: () => void }) {
  if (held.madeVersion) {
    return (
      <span className="hint">
        {held.undone ? `Undone: ${held.summary}` : `Made what was held back: ${held.summary}`}
        {!held.undone && <button type="button" className="link" disabled={busy} onClick={onUndo}>Undo</button>}
      </span>
    );
  }
  const what = `Held back ${held.items.length} you didn't ask for: ${heldLine(held)}`;
  if (held.expired || changedSince) return <span className="hint">{what} The copy has changed since, so it can't be made.</span>;
  return (
    <div className="hint">
      <span>{what}</span>
      <details>
        <summary>Show</summary>
        <ul>{held.items.map((item, i) => <li key={i}><HeldItem item={item} /></li>)}</ul>
      </details>
      <button type="button" className="link" disabled={busy} onClick={onMake}>Make it</button>
    </div>
  );
}

/** "Changes a paragraph: “…”.", or the first with how many more. */
function heldLine(held: HeldChange): string {
  const first = held.items[0]?.line ?? "";
  const more = held.items.length > 1 ? ` and ${held.items.length - 1} more` : "";
  return `${first}${more}.`;
}

/** One change held back, before and after, as plain text. */
function HeldItem({ item }: { item: HeldChange["items"][number] }) {
  return (
    <>
      {item.line}
      <p>Before: {item.before || "(nothing)"}</p>
      <p>After: {item.after || "(nothing)"}</p>
    </>
  );
}

/** A change the tutor took the question to ask for, offered with its cost: the question's cost didn't show it. */
function OfferedChange({ change, busy, readsChosen, onMake }: { change: ConversationChange; busy: boolean; readsChosen: number; onMake: (priced: PricedChange) => void }) {
  const [offer, setOffer] = useState<{ read: boolean; offer: ChangeOffer | null }>({ read: false, offer: null });
  useEffect(() => {
    let live = true;
    setOffer({ read: false, offer: null });
    api
      .getChangeOffer(change.sourceId, change.request, change.at)
      .then((o) => live && setOffer({ read: true, offer: o }))
      .catch(() => live && setOffer({ read: true, offer: null }));
    return () => {
      live = false;
    };
  }, [change.sourceId, change.request, readsChosen]);
  if (offer.offer?.tooLong) return <p className="hint change-result">Too long to change at once; ask for a section.</p>;
  // Made as priced here: the gateway refuses it, spending nothing, if what it would read has changed since.
  const priced = pricedNow(offer.read ? { asked: change.request, sourceId: change.sourceId, at: change.at, offer: offer.offer } : null, change.request);
  return (
    <div className="change-result">
      <span className="hint">The tutor can make this change: “{change.request}”.</span>
      <button type="button" className="btn secondary small" disabled={busy || !priced} onClick={() => priced && onMake(priced)}>
        Make this change
        <OfferCost offer={offer.offer} read={offer.read} />
      </button>
    </div>
  );
}

/** Where a question is answered, beside its cost: "answered on this computer by …", or what is sent to whom. */
function whereAnswered(who: { model: string; local: boolean }, reads: SpaceAsk["reads"]): string {
  if (who.local) return `answered on this computer by ${who.model}`;
  const what = reads === "whole" ? "copy" : "passages";
  return `${what} sent to ${who.model}`;
}

/** Where what the tutor reads goes, said once under an empty conversation. */
function sentNote(who: { model: string; local: boolean }, reads: SpaceAsk["reads"]): string {
  if (who.local) return reads === "whole" ? `${who.model} answers here, on this computer, from the copy you're reading.` : `Passages are picked on this computer, and ${who.model} answers from them here.`;
  if (reads === "whole") return `The copy you're reading, this conversation and your open questions are sent to ${who.model}.`;
  return `Passages are picked on this computer. Only those, this conversation and your open questions are sent to ${who.model}.`;
}

/** "Copy cached: about 12,300 tokens at the cached price": while the copy is in the model's cache. */
export function cachedText(cached: SpaceAsk["cached"]): string | null {
  if (!cached) return null;
  return `Copy cached: about ${cached.tokens.toLocaleString("en-US")} tokens at the cached price`;
}

/** The panel's line on what the tutor reads of the document open (RT1), and whether the copy is cached. */
export function CopyReads({ ask, scan = false, onChoose }: { ask: Pick<SpaceAsk, "reads" | "cached" | "choice" | "leftOut">; /** The document open is a scan (PD2): its page on screen is what is sent. */ scan?: boolean; /** Long documents can be read whole or not (RT9). */ onChoose?: ((whole: boolean) => void) | undefined }) {
  const cached = !scan && ask.reads === "whole" ? cachedText(ask.cached) : null;
  const { text, title } = readsText(ask, scan);
  return (
    <p className="hint copy-reads" title={title}>
      {text}
      {cached && ` · ${cached}`}
      {ask.choice && onChoose && (
        <>
          {" · "}
          <ReadsChoice choice={ask.choice} all={ask.reads === "whole" && !ask.leftOut} onChoose={onChoose} />
        </>
      )}
    </p>
  );
}

/** What the tutor reads of the document open, and more on hover. */
function readsText(ask: Pick<SpaceAsk, "reads" | "choice" | "leftOut">, scan: boolean): { text: string; title: string } {
  if (scan) return { text: "Sees the page on screen", title: "A scan has no text. Each question sends a picture of the page you're on, if the tutor's model can see pictures." };
  if (ask.reads === "whole") return { text: "Reads the whole copy", title: `Each question sends this copy whole, with its map, and the space's other copies while they ${ask.leftOut ? "are short" : "fit"}.` };
  return { text: "Reads the parts you ask about", title: `This copy is ${ask.choice ? "long" : "too long to send whole"}: each question sends its map, the section you're reading, the sections you name and the passages your words pick.` };
}

/** Send long documents whole with each question, or not (RT9): the one open or, when it is short, the space's others. `all`: they are sent now. */
function ReadsChoice({ choice, all, onChoose }: { choice: NonNullable<SpaceAsk["choice"]>; all: boolean; onChoose: (whole: boolean) => void }) {
  const less = choice.others ? "Read only this document" : "Read only the parts";
  const more = choice.others ? "Read the others too" : "Read the whole document";
  const title = all
    ? `Costs less: each question sends only ${choice.others ? "this document, and passages of the others that your words pick" : "the parts it needs"}.`
    : `For questions about all of ${choice.others ? "them" : "it"}. Each question then sends about ${choice.tokens.toLocaleString("en-US")} tokens; its cost is shown beside Ask.`;
  return (
    <button type="button" className="link" title={title} onClick={() => onChoose(!all)}>
      {all ? less : more}
    </button>
  );
}

/**
 * **Sources** under an answer with none (RT7), with its cost (tokens on hover): asks where the document says what it
 * says. Gone once the answer has sources; after a look that found none, that is said, and it stays.
 */
export function SourcesButton({ reply, estimate, finding, noneFound, disabled, onFind }: { reply: SpaceMessage; estimate: Estimate | null; finding: boolean; noneFound: boolean; disabled: boolean; onFind: () => void }) {
  if (reply.cited) return null;
  if (finding) return <span role="status">Finding sources…</span>;
  return (
    <>
      {noneFound && <span role="status">No passages in the copy back this answer.</span>}
      <button type="button" className="link" disabled={disabled} title={estimate ? modelsText(estimate) : "Where the document says this"} onClick={onFind}>
        Sources{estimate && <span className="ask-cost"> {costText(estimate)}</span>}
      </button>
    </>
  );
}

/** A few ways in, for an empty conversation. */
const STARTERS = ["What is this about?", "What should I know first?", "Suggest learning goals for this"];
