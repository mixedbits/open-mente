import { ConfirmButton } from "./Confirm.tsx";
import { VectorDiagram } from "./VectorDiagram.tsx";
import { parseVectors } from "./vectors.ts";
import { TutorArtworks } from "./TutorArtworks.tsx";
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { ChangeOffer, FixProposal, SpaceAsk, SpaceMessage, SpaceView, TutorSentence } from "./api.ts";
import { CLEAN_UP_THIS_COPY } from "./CleanUp.tsx";
import { CostHint, costText, modelsText } from "./CostEstimate.tsx";
import { FixProposalView } from "./FixText.tsx";
import { CheckUnderstanding } from "./CheckUnderstanding.tsx";
import { InlineText } from "./MathText.tsx";
import { SketchBlock } from "./SketchFigure.tsx";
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
 * A question that asks for the copy to be changed (RT3): "keep only the English", "drop the sidebar", "can you fix the
 * broken table in section 3", "clean up this copy" (RT5). Sent, such a question asks the tutor for a proposal.
 */
export function asksForChange(question: string): boolean {
  if (ASKS_ABOUT.test(question) && !ASKS_THE_TUTOR.test(question)) return false;
  if (LEADS_WITH_A_CHANGE.test(question)) return true;
  return NAMES_THE_COPY.test(question) && HAS_A_CHANGE.test(question);
}

/**
 * Whether sending what is written asks for a change to the document open (RT5) rather than a question: it asks for one,
 * and no passage is attached to ask about.
 */
export function sendsAsChange(question: string, attached: boolean, documentOpen: boolean): boolean {
  return documentOpen && !attached && asksForChange(question.trim());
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
  /** The reply being written: its sentences so far, each already checked against the document. */
  const [arriving, setArriving] = useState<TutorSentence[]>([]);
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  const { started, setStarted } = useStartedGoals(slug);
  const [keeping, setKeeping] = useState(false);
  /** The reply being explained back (Check my understanding). */
  const [checking, setChecking] = useState<number | null>(null);
  /** The reply that just finished: what follows its text (sources, goals, actions) eases in, once. */
  const [arrived, setArrived] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What a change asked for here costs, asked of the whole copy open (RT3); null when it can't be asked. */
  const [changeOffer, setChangeOffer] = useState<{ asked: string; offer: ChangeOffer } | null>(null);
  /** A change asked for, and the tutor's proposal once it is made (nothing is changed until Make it). */
  const [changing, setChanging] = useState<{ sourceId: number; request: string; proposal: FixProposal | null } | null>(null);
  const [making, setMaking] = useState(false);
  const [changeSaid, setChangeSaid] = useState<string | null>(null);
  /** Aborts the change being proposed (Stop): the gateway aborts its call. */
  const proposing = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const end = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    api.getSpace(slug).then((v) => live && setView(v)).catch(() => {});
    api.getSpaceTutor(slug).then((m) => live && setMessages(m)).catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [slug]);
  // A question asking for a change: what it would cost, by what it asks of, read once typing pauses.
  const asked = question.trim();
  useEffect(() => {
    if (!current || !asksForChange(asked)) return setChangeOffer(null);
    let live = true;
    const t = setTimeout(() => {
      api
        .getChangeOffer(current.sourceId, asked, readingBlock())
        .then((offer) => live && setChangeOffer(offer ? { asked, offer } : null))
        .catch(() => {});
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
    if (waiting) return;
    setError(null);
    setWaiting({ text: turn.question ?? (turn.explain ? "Explain this simply." : "What does this mean?"), quote: turn.selection?.text ?? null });
    // What was typed and attached goes with the turn now: anything written while it's answered is for the next one.
    const typed = { question, about };
    if (!turn.explain) {
      setQuestion("");
      setAbout(null);
    }
    try {
      // The document open, so the tutor reads it first, and where in it the learner is, when the page knows.
      const added = await api.askSpaceTutor(slug, { ...turn, ...readingNow() }, (s) => setArriving((a) => [...a, s]));
      onAnswered();
      setMessages((m) => [...(m ?? []), ...added]);
      setArrived(added[added.length - 1]?.id ?? null);
    } catch (e) {
      setError((e as Error).message);
      // Not sent: put it back, unless something newer was written meanwhile.
      if (!turn.explain) {
        setQuestion((q) => q || typed.question);
        setAbout((a) => a ?? typed.about);
      }
    } finally {
      setWaiting(null);
      setArriving([]);
    }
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
   * changes yet. `typed`: the words came from the box, and are cleared from it while the tutor reads.
   */
  async function proposeChange(request: string, typed: boolean) {
    if (!current || changing || waiting) return;
    setError(null);
    setChangeSaid(null);
    setChanging({ sourceId: current.sourceId, request, proposal: null });
    if (typed) setQuestion("");
    const abort = new AbortController();
    proposing.current = abort;
    try {
      const proposal = await api.requestCopyChange(current.sourceId, request, readingBlock(), abort.signal);
      setChanging({ sourceId: current.sourceId, request, proposal });
    } catch (e) {
      setChanging(null);
      if (abort.signal.aborted) setChangeSaid("Stopped. Nothing was changed.");
      else setError((e as Error).message);
      if (typed) setQuestion((q) => q || request);
    } finally {
      proposing.current = null;
    }
  }
  /** Stop: the change being proposed is let go, and its call aborted. */
  function stopChange() {
    proposing.current?.abort();
  }
  // Clean up this copy, clicked by the copy's line: asked here, or put in the box while the tutor is busy.
  useEffect(() => {
    if (!cleanUpAsked) return;
    if (changing || waiting) {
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
  async function startOver() {
    try {
      setMessages(await api.clearSpaceTutor(slug));
      setChecking(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const who = view?.ask;
  /** What a question costs: about the document open, once known. */
  const estimate = ask?.estimate ?? who?.estimate ?? null;
  const ready = question.trim().length >= 2 || !!about;
  // A question asking for a change to the copy open is sent as one (RT5): the button says so, with its estimate.
  const asChange = sendsAsChange(question, !!about, !!current);
  const offer = asChange && changeOffer?.asked === asked ? changeOffer.offer : null;
  const changeReady = !!offer && !offer.tooLong;
  const sent = who ? sentNote(who, ask?.reads ?? "parts") : "";
  const empty = messages !== null && messages.length === 0 && !waiting;
  return (
    <div className="panel space-tutor">
      {empty && (
        <div className="tutor-welcome">
          <h3>Ask about what you're reading</h3>
          <p className="muted">Select any passage to ask about it, or start here. A numbered sentence comes from the document: press the number to see where. The rest is the tutor's own explanation.</p>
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
            <div key={m.id} className={`tutor-reply ${m.id === arrived ? "arrived" : ""}`}>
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
                {m.sketch && <SketchBlock block={m.sketch} />}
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
                    {cited.length === 0 && !m.term && <span>From the tutor, not the document.</span>}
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
        {changing && <ChangeTurn request={changing.request} proposal={changing.proposal} making={making} onMake={() => void makeChange()} onClose={() => setChanging(null)} onStop={stopChange} />}
        {changeSaid && <p className="hint" role="status">{changeSaid}</p>}
        {waiting && (
          <>
            <div className="bubble user arriving">
              {waiting.quote && <blockquote>{waiting.quote.length > 220 ? `${waiting.quote.slice(0, 220)}…` : waiting.quote}</blockquote>}
              {waiting.text}
            </div>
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
      {error && <p className="error-text" role="alert">{error}</p>}
      <form
        className="tutor-ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || waiting || changing) return;
          if (asChange) {
            if (changeReady) void proposeChange(asked, true);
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
        <div className="tutor-ask-row">
          <input ref={input} type="text" value={question} maxLength={500} placeholder={about ? "Your question about this passage" : "Ask about this document"} aria-label="Your question for the tutor" onChange={(e) => setQuestion(e.target.value)} />
          <button type="submit" className="btn" disabled={!ready || !!waiting || !!changing || !who || (asChange && !changeReady)}>
            {asChange ? "Propose this change" : "Ask"}
            {changeReady && offer.estimate && <span className="ask-cost" title={modelsText(offer.estimate)}>{costText(offer.estimate)}</span>}
          </button>
        </div>
        {asChange && <ChangeOfferRow offer={offer} busy={!!waiting || !!changing} onAskInstead={() => void send({ question: asked })} />}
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
      {who && ask && <CopyReads ask={ask} />}
      {empty && sent && <p className="hint">{sent}</p>}
      {view && !who && <p className="hint">Connect a model in Settings to ask.</p>}
    </div>
  );
}

/** What sending a change does, and what of the copy it is asked of; or, too long for the calls one may make, to name a section. Either way, it can be asked as a question instead. */
export function ChangeOfferRow({ offer, busy, onAskInstead }: { offer: ChangeOffer | null; busy: boolean; onAskInstead: () => void }) {
  return (
    <div className="tutor-ask-row tutor-change">
      <span className="hint">{changeOfferText(offer)}</span>
      <button type="button" className="link" disabled={busy} onClick={onAskInstead}>Ask it as a question instead</button>
    </div>
  );
}

/** "The tutor proposes a change to your copy; nothing changes until you say so.", or why it can't be asked. */
function changeOfferText(offer: ChangeOffer | null): string {
  if (offer?.tooLong) return "Too long to change at once; name a section.";
  const what = !offer || offer.scope === "the whole copy" ? "your copy" : offer.scope;
  return `The tutor proposes a change to ${what}; nothing changes until you say so.`;
}

/**
 * A change asked for, in the conversation (RT3, RT5): the words, then the tutor reading, as for a question, with
 * **Stop**; then its proposal, with **Make it**.
 */
export function ChangeTurn({ request, proposal, making, onMake, onClose, onStop }: { request: string; proposal: FixProposal | null; making: boolean; onMake: () => void; onClose: () => void; onStop: () => void }) {
  return (
    <>
      <div className="bubble user">{request}</div>
      <div className="tutor-reply change-proposal">
        {proposal ? (
          <FixProposalView proposal={proposal} busy={making} onMake={onMake} onClose={onClose} />
        ) : (
          <div className="tutor-reading" role="status">
            <span className="dots" aria-hidden="true"><i /><i /><i /></span>
            Reading the document{" "}
            <button type="button" className="link" onClick={onStop}>Stop</button>
          </div>
        )}
      </div>
    </>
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

/** A few ways in, for an empty conversation. */
const STARTERS = ["What is this about?", "What should I know first?", "Suggest learning goals for this"];
