import { ConfirmButton } from "./Confirm.tsx";
import { VectorDiagram } from "./VectorDiagram.tsx";
import { parseVectors } from "./vectors.ts";
import { TutorArtworks } from "./TutorArtworks.tsx";
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { ChangeOffer, Estimate, FixProposal, SpaceAsk, SpaceMessage, SpaceView, TutorSentence } from "./api.ts";
import { CLEAN_UP_THIS_COPY, isGeneralCleanUp } from "./CleanUp.tsx";
import { CostHint, costText, modelsText } from "./CostEstimate.tsx";
import { FixProposalView } from "./FixText.tsx";
import { CheckUnderstanding } from "./CheckUnderstanding.tsx";
import { InlineText } from "./MathText.tsx";
import { ReplySketch } from "./SketchFigure.tsx";
import { keptAfterStop, SendOrStop, stopOnEscape, StoppedNote, StopStatus, useReplyStop } from "./StopReply.tsx";
import { SuggestedGoals, useStartedGoals } from "./SuggestedGoals.tsx";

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
/** The verb at the start, after a "please" or a "can you": "drop…", "please remove…", "can you fix…". */
const LEADS_WITH_A_CHANGE = new RegExp(String.raw`^\s*(?:(?:please|kindly|now|also|and|then|can you|could you|would you|will you)[\s,]+)*(?:(?:${CHANGE_VERBS})\b|${CLEANS})`, "i");
const HAS_A_CHANGE = new RegExp(String.raw`\b(?:(?:${CHANGE_VERBS})\b|${CLEANS})`, "i");
/** The copy named: "the copy", "this text", "this page", "section 3", "the sidebar", "the translation". */
const NAMES_THE_COPY = /\b(?:the|this|my) (?:copy|text|page|sidebar|translation)\b|\bsection \d+\b/i;
/** A question about the reading ("why did they remove…"), unless it asks the tutor to do something ("how could you…"). */
const ASKS_ABOUT = /^\s*(?:why|what|how|when|who)\b/i;
const ASKS_THE_TUTOR = /\b(?:can|could) you\b/i;

/**
 * A question that may ask for the copy to be changed (RT3): "keep only the English", "drop the sidebar", "can you fix the
 * broken table in section 3". Such a question is offered **Propose this change** beside **Ask**; Ask still asks it.
 */
export function asksForChange(question: string): boolean {
  if (ASKS_ABOUT.test(question) && !ASKS_THE_TUTOR.test(question)) return false;
  if (LEADS_WITH_A_CHANGE.test(question)) return true;
  return NAMES_THE_COPY.test(question) && HAS_A_CHANGE.test(question);
}

/**
 * What sending what is written does (RT5): a clean-up asked in general ("clean up this copy", "tidy this up", "clean
 * section 2") goes straight to the clean-up of the document open; anything else, and anything with a passage attached,
 * is a question.
 */
export function sendsAs(question: string, attached: boolean, documentOpen: boolean): "clean-up" | "question" {
  if (documentOpen && !attached && isGeneralCleanUp(question)) return "clean-up";
  return "question";
}

/** The id of a reply's element in the conversation: the Sketchbook goes to the reply a sketch was drawn in (SK10). */
export function replyElementId(messageId: number): string {
  return `space-reply-${messageId}`;
}

/** A reply's text as a note keeps it: its sentences, each quote after its sentence, then the sketch it drew (SK2) as its block. */
export function keptText(reply: SpaceMessage): string {
  const sentences = (reply.sentences ?? []).map((s) => (s.quote ? `${s.text}\n\n“${s.quote}” (${s.title}${s.where ? `, ${s.where}` : ""})` : s.text));
  if (reply.sketch) sentences.push("```sketch\n" + reply.sketch + "\n```");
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
  return (
    <p className={`tutor-prose ${live ? "live" : ""}`}>
      {sentences.map((s, j) => (
        <span key={j} className={s.quote ? "tutor-s" : "tutor-s own"} {...(s.quote ? {} : { title: "The tutor's own words, not the document's" })}>
          {/* A sentence is one run of text: display math is shown in line, and a stray line break is a space. */}
          <InlineText text={s.text.replace(/\$\$/g, "$").replace(/\s*\n+\s*/g, " ")} />
          {s.quote && s.sourceId !== null && (
            <button type="button" className="cite" title={`“${s.quote}”`} aria-label={`Source ${numberOf(s.quote)}: open the document at these words`} onClick={() => onRead(s.sourceId!, s.quote!)}>{numberOf(s.quote)}</button>
          )}{" "}
        </span>
      ))}
    </p>
  );
}

/**
 * The tutor beside a space's document (D66, RN2): one running conversation. What it says the
 * document says carries a small number that opens the document at the words it rests on (checked against the saved copy);
 * a sentence without a quote is the tutor's own explanation. The copy open is sent whole while it fits
 * (RT1); a longer one as its map and the parts asked about, picked on this computer. With them go the
 * recent turns and your open questions.
 */
export function SpaceTutor({
  slug,
  request,
  current,
  readingBlock,
  ask,
  onAnswered,
  onRead,
  onKept,
  onGoalStarted,
  onOpenGoal,
  onCopyChanged,
  copyEdits,
  cleanUpAsked = 0,
}: {
  slug: string;
  request: TutorRequest | null;
  /** The document open beside the tutor: a kept reply with no quote of its own is filed under it, and the tutor reads it first (RT1). */
  current: { sourceId: number; title: string } | null;
  /** The block of the document open at the top of the view, when the reader knows it: the tutor is told where the learner is. */
  readingBlock: () => number | null;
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
  /** Counts changes made to the copy, here or in the reader (made, or undone): what a change costs is read again. */
  copyEdits: number;
  /** Counts clicks on **Clean up this copy** by the copy's line (RT5): each asks for a clean-up here. */
  cleanUpAsked?: number;
}) {
  const [view, setView] = useState<SpaceView | null>(null);
  const [messages, setMessages] = useState<SpaceMessage[] | null>(null);
  const [question, setQuestion] = useState("");
  /** A passage picked with "Ask the tutor", waiting for its question. */
  const [about, setAbout] = useState<{ sourceId: number; text: string } | null>(null);
  /** The turn being answered, shown while the tutor reads. */
  const [waiting, setWaiting] = useState<{ text: string; quote: string | null } | null>(null);
  /** The turn last stopped (TS1): its question stays, with no reply, until the next is asked. */
  const [stopped, setStopped] = useState<{ text: string; quote: string | null } | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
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
   * The words sent are only sent on an offer read for them (see offerRead).
   */
  const [changeOffer, setChangeOffer] = useState<{ asked: string; offer: ChangeOffer | null } | null>(null);
  /** A change asked for, and the tutor's proposal once it is made (nothing is changed until Make it). */
  const [changing, setChanging] = useState<{ sourceId: number; request: string; proposal: FixProposal | null } | null>(null);
  const [making, setMaking] = useState(false);
  const [changeSaid, setChangeSaid] = useState<string | null>(null);
  /** The tutor is reading the copy for a change asked for. */
  const changeReading = !!changing && !changing.proposal;
  const end = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    api.getSpace(slug).then((v) => live && setView(v)).catch(() => {});
    api.getSpaceTutor(slug).then((m) => live && setMessages(m)).catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug]);
  // A question asking for a change: what it would cost, by what it asks of, read once typing pauses. The last one read
  // stays until then (see offerWhileTyping).
  const asked = question.trim();
  useEffect(() => {
    if (!current || !asksForChange(asked)) return setChangeOffer(null);
    let live = true;
    const t = setTimeout(() => {
      api
        .getChangeOffer(current.sourceId, asked, readingBlock())
        .then((offer) => live && setChangeOffer({ asked, offer }))
        .catch(() => live && setChangeOffer({ asked, offer: null }));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asked, current?.sourceId, copyEdits]);
  // A new turn is brought into view; opening the space with a conversation already in it doesn't move the page.
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) end.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    else shown.current = messages !== null;
  }, [messages?.length, waiting, arriving.length]);

  /** The document open, so the tutor reads it first, and where in it the learner is, when the reader knows. */
  function readingNow(): { reading?: { sourceId: number; block?: number } } {
    if (!current) return {};
    const block = readingBlock();
    return { reading: { sourceId: current.sourceId, ...(block === null ? {} : { block }) } };
  }
  async function send(turn: { question?: string; selection?: { sourceId: number; text: string }; explain?: boolean }) {
    if (waiting || changeReading) return;
    setError(null);
    setStopped(null);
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
      const added = await api.askSpaceTutor(slug, { ...turn, ...readingNow() }, (s) => setArriving((a) => [...a, s]), signal);
      onAnswered();
      setMessages((m) => [...(m ?? []), ...added]);
      setArrived(added[added.length - 1]?.id ?? null);
    } catch (e) {
      if (signal.aborted) {
        showStopped(asking, savedBefore);
        return;
      }
      setError((e as Error).message);
      // Not sent: put it back, unless something newer was written meanwhile.
      if (!turn.explain) {
        setQuestion((q) => q || typed.question);
        setAbout((a) => a ?? typed.about);
      }
    } finally {
      replyStop.finish(signal);
      setWaiting(null);
      setArriving([]);
    }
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
    const selection = { sourceId: request.sourceId, text: request.text };
    if (request.explain && !waiting && view?.ask) void send({ selection, explain: true });
    else {
      setAbout(selection);
      input.current?.focus();
    }
  }, [request?.seq]);

  /**
   * A change asked for (RT3), a clean-up too (RT5): the tutor proposes a change to the copy open, as asked; nothing
   * changes yet. A proposal already open is replaced. The tutor's Stop (TS1) stops it: the request is closed and the
   * gateway aborts its call. `typed`: the words came from the box, and are cleared from it while the tutor reads.
   */
  async function proposeChange(request: string, typed: boolean) {
    if (!current || changeReading || waiting) return;
    setError(null);
    setChangeSaid(null);
    setStopped(null);
    setChanging({ sourceId: current.sourceId, request, proposal: null });
    if (typed) setQuestion("");
    const signal = replyStop.begin();
    try {
      const proposal = await api.requestCopyChange(current.sourceId, request, readingBlock(), signal);
      setChanging({ sourceId: current.sourceId, request, proposal });
    } catch (e) {
      setChanging(null);
      if (signal.aborted) setChangeSaid("Stopped. Nothing was changed.");
      else setError((e as Error).message);
      if (typed) setQuestion((q) => q || request);
    } finally {
      replyStop.finish(signal);
    }
  }
  // Clean up this copy, clicked by the copy's line: asked here (in place of a proposal open), or put in the box while the tutor is busy.
  useEffect(() => {
    if (!cleanUpAsked) return;
    if (changeReading || waiting) {
      setQuestion(CLEAN_UP_THIS_COPY);
      input.current?.focus();
    } else void proposeChange(CLEAN_UP_THIS_COPY, false);
  }, [cleanUpAsked]);
  /** Make it: the proposal, checked again against the copy it was made for. */
  async function makeChange() {
    if (!changing?.proposal || making) return;
    setMaking(true);
    setError(null);
    try {
      await api.makeCopyChange(changing.sourceId, changing.proposal);
      setChanging(null);
      setChangeSaid("Your copy is changed. The reader marks each changed passage, and its list of changes has Undo.");
      onCopyChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setMaking(false);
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
        doc: api.textToDoc(keptText(reply)),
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
  async function startOver() {
    try {
      setMessages(await api.clearSpaceTutor(slug));
      setChecking(null);
      setStopped(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const who = view?.ask;
  /** What a question costs: about the document open, once known. */
  const estimate = ask?.estimate ?? who?.estimate ?? null;
  const ready = question.trim().length >= 2 || !!about;
  /** The tutor is answering, or reading the copy for a change: Stop takes the send button's place. */
  const busy = !!waiting || changeReading;
  // A question asking for a change to the copy open is offered Propose this change, with its estimate; a clean-up
  // asked in general is sent on Enter as a clean-up, with its estimate in a row above the box (RT5).
  const cleaning = sendsAs(asked, !!about, !!current) === "clean-up";
  /** The row on screen: the last offer read, kept while typing so the box stays put (TI1); its cost shows once read for these words. */
  const offer = !about && !changeReading ? offerWhileTyping(changeOffer?.offer ?? null, asked) : null;
  /** Read for the words written now: only then is its cost shown, or what it asks of sent. */
  const read = offerRead(changeOffer, asked);
  /** A clean-up can't be sent when the copy is too long for it: the offer's row says to name a section. */
  const cleanUpTooLong = cleaning && !!read.offer?.tooLong;
  /** A clean-up is sent only with its estimate read for these words (or known not to be had). */
  const canCleanUp = cleaning && read.now && !cleanUpTooLong;
  const sent = who ? sentNote(who, ask?.reads ?? "parts") : "";
  const empty = messages !== null && messages.length === 0 && !waiting && !stopped && !changing;

  return (
    <div className="panel space-tutor">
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
      <div className="tutor-log" aria-live="polite" aria-relevant="additions">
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
                    {who && <SourcesButton reply={m} estimate={ask?.sources ?? null} finding={citing === m.id} noneFound={noSources.has(m.id)} disabled={citing !== null} onFind={() => void findSources(m)} />}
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
        {changing && <ChangeTurn request={changing.request} proposal={changing.proposal} making={making} onMake={() => void makeChange()} onClose={() => setChanging(null)} />}
        {changeSaid && <p className="hint" role="status">{changeSaid}</p>}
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
              <div className="tutor-reading" role="status">
                <span className="dots" aria-hidden="true"><i /><i /><i /></span>
                {arriving.length ? "Writing" : "Reading the document"}
              </div>
            </div>
          </>
        )}
        <div ref={end} />
      </div>
      <StopStatus stopped={!!stopped && !waiting} />
      {error && <p className="error-text" role="alert">{error}</p>}
      {/* Above the box too: the cache's note comes and goes after a reply (TI1). */}
      {who && ask && <CopyReads ask={ask} />}
      <form
        className="tutor-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          if (cleaning) {
            if (canCleanUp) void proposeChange(asked, true);
            return;
          }
          void send({ ...(question.trim() ? { question: question.trim() } : {}), ...(about ? { selection: about } : {}) });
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
        {cleaning && !cleanUpTooLong && <CleanUpRow offer={read.offer} read={read.now} />}
        {offer && (!cleaning || cleanUpTooLong) && <ChangeOfferRow offer={offer} read={read.now} busy={busy} onPropose={() => void proposeChange(asked, true)} />}
        <div className="tutor-ask-row">
          <input ref={input} type="text" value={question} maxLength={500} placeholder={about ? "Your question about this passage" : "Ask about this document"} aria-label="Your question for the tutor" onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => stopOnEscape(e, busy, () => replyStop.stop())} />
          {/* While the tutor answers, or reads the copy for a change, Stop takes the send button's place. */}
          <SendOrStop busy={busy} onStop={() => replyStop.stop()}>
            <SendButton cleaning={cleaning} disabled={!ready || !who || (cleaning && !canCleanUp)} />
          </SendOrStop>
        </div>
        {!empty && (
          <div className="tutor-ask-row tutor-foot">
            {/* What a question costs and where the passages go, always in sight. */}
            <span className="hint">
              {estimate && <CostHint estimate={estimate} per="question" />}
              {who && ` · ${whereAnswered(who, ask?.reads ?? "parts")}`}
            </span>
            {messages && messages.length > 0 && <ConfirmButton className="link" ask="Clear this conversation? Replies you kept stay in your notebook." yes="Clear it" onConfirm={() => void startOver()}>Start over</ConfirmButton>}
          </div>
        )}
      </form>
      {empty && sent && <p className="hint">{sent}</p>}
      {view && !who && <p className="hint">Connect a model in Settings to ask.</p>}
    </div>
  );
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

/**
 * The send button: **Ask**, or **Clean up** when what is written asks for a clean-up in general (RT5). Its cost is in
 * the row above the box: on the button it made the box wrap, or squeezed it, in a narrow panel.
 */
export function SendButton({ cleaning, disabled }: { cleaning: boolean; disabled: boolean }) {
  if (!cleaning) {
    return <button type="submit" className="btn" disabled={disabled}>Ask</button>;
  }
  return (
    <button type="submit" className="btn" disabled={disabled} title="The tutor proposes a clean-up of your copy; nothing changes until you say so">
      Clean up
    </button>
  );
}

/** What sending a clean-up does, and its cost, above the box: the cost once read, or that it couldn't be worked out. */
export function CleanUpRow({ offer, read }: { offer: ChangeOffer | null; read: boolean }) {
  return (
    <div className="tutor-ask-row tutor-change">
      <span className="hint">
        Clean up: the tutor proposes a clean-up of {scopeText(offer)}; nothing changes until you say so.{" "}
        <OfferCost offer={offer} read={read} />
      </span>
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
export function offerRead(last: { asked: string; offer: ChangeOffer | null } | null, asked: string): { now: boolean; offer: ChangeOffer | null } {
  if (!last || last.asked !== asked) return { now: false, offer: null };
  return { now: true, offer: last.offer };
}

/**
 * A change asked for, in the conversation (RT3, RT5): the words, then the tutor reading, as for a question (the box's
 * Stop stops it); then its proposal, with **Make it**.
 */
export function ChangeTurn({ request, proposal, making, onMake, onClose }: { request: string; proposal: FixProposal | null; making: boolean; onMake: () => void; onClose: () => void }) {
  return (
    <>
      <div className="bubble user">{request}</div>
      <div className="tutor-reply change-proposal">
        {proposal ? (
          <FixProposalView proposal={proposal} busy={making} onMake={onMake} onClose={onClose} />
        ) : (
          <div className="tutor-reading" role="status">
            <span className="dots" aria-hidden="true"><i /><i /><i /></span>
            Reading the document
          </div>
        )}
      </div>
    </>
  );
}

/** Propose this change, with what it costs; or, asked of more than one go can take, a word to name a section. */
export function ChangeOfferRow({ offer, read, busy, onPropose }: { offer: ChangeOffer; read: boolean; busy: boolean; onPropose: () => void }) {
  if (offer.tooLong) {
    return (
      <div className="tutor-ask-row tutor-change">
        <span className="hint">Too long to change at once; name a section.</span>
      </div>
    );
  }
  return (
    <div className="tutor-ask-row tutor-change">
      <span className="hint">The tutor proposes a change to {scopeText(offer)}; nothing changes until you say so.</span>
      <button type="button" className="btn secondary small" disabled={busy || !read} onClick={onPropose}>
        Propose this change
        <OfferCost offer={offer} read={read} />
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
export function CopyReads({ ask }: { ask: Pick<SpaceAsk, "reads" | "cached"> }) {
  const whole = ask.reads === "whole";
  const title = whole
    ? "Each question sends this copy whole, with its map, and the space's other copies while they fit."
    : "This copy is too long to send whole: each question sends its map, the section you're reading, the sections you name and the passages your words pick.";
  const cached = whole ? cachedText(ask.cached) : null;
  return (
    <p className="hint copy-reads" title={title}>
      {whole ? "Reads the whole copy" : "Reads the parts you ask about"}
      {cached && ` · ${cached}`}
    </p>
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
