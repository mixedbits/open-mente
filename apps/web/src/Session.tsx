import { HighlightNote } from "./HighlightNote.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api.ts";
import type { CheckResult, DueCard, PracticeItem, PrepareProgress, SessionStep, SessionSummary, SessionView } from "./api.ts";
import { InlineText } from "./MathText.tsx";
import { ReportProblem } from "./ReportProblem.tsx";
import { PhoneAnswers } from "./PhoneLink.tsx";
import { PanelResizer, useLessonPanel } from "./LessonPanel.tsx";
import { WorksheetMaker } from "./Worksheets.tsx";
import { anchorOf, fingerprint, useNoteMarks } from "./marks.ts";
import { NoteChoices } from "./NoteChoices.tsx";
import { useActionEstimates } from "./CostEstimate.tsx";
import { usePracticeQueue } from "./usePracticeQueue.ts";
import type { OfferedWorksheet } from "./suggested.ts";
import { TutorDrawer } from "./TutorDrawer.tsx";
import { checkStep } from "./session/checkStep.tsx";
import { GraphDrawer, NotesDrawer } from "./session/drawers.tsx";
import { learnStep } from "./session/learnStep.tsx";
import { lessonOverview } from "./session/lessonOverview.tsx";
import { LessonRail } from "./session/LessonRail.tsx";
import { NewLessonConfirm } from "./session/NewLessonConfirm.tsx";
import { NoteAddedToast } from "./session/NoteAddedToast.tsx";
import { freshProblems, withFreshChecks } from "./session/phoneGrades.ts";
import { practiceStep } from "./session/practiceStep.tsx";
import { preparingPanel } from "./session/preparingPanel.tsx";
import { SelectionButtons } from "./session/SelectionButtons.tsx";
import { SessionSteps } from "./session/SessionSteps.tsx";
import { laterStep, lessonSteps, usable, writesFormulas } from "./session/steps.ts";
import { summaryPanel } from "./session/summaryPanel.tsx";
import { useGoalNotes } from "./session/useGoalNotes.ts";
import { useHighlight, type Picked } from "./session/useHighlight.ts";
import { useSidePanels } from "./session/useSidePanels.ts";
import { warmupStep } from "./session/warmupStep.tsx";
import { wrapUpStep } from "./session/wrapUpStep.tsx";

export { LessonView, StretchTask } from "./session/LessonView.tsx";
export { prepText } from "./session/steps.ts";

interface Props {
  slug: string;
  goalStatement: string;
  /** Study this concept (chosen on the roadmap) instead of the next one. */
  conceptId?: string | null;
  /** Its title, while its session is being prepared. */
  conceptTitle?: string | null;
  /** What the learner asked this session to focus on, typed before starting (H1). */
  context?: string | null;
  /** A note to show in this lesson's explanation, asked for from the notebooks (NB6b): `seq` changes with each ask. */
  showNote?: { noteId: number; sessionId: string; seq: number } | null;
  onExit: () => void;
  /** A goal the tutor suggested was started: the list of goals has one more. */
  onGoalStarted: () => void;
  onOpenGoal: (slug: string) => void;
  /** The lesson queue changed from here (this lesson's practice went in, or came out): its toast reads it again. */
  onQueueChanged?: () => void;
  /** Open a worksheet made from this lesson. */
  onWorksheet: (id: string) => void;
}

/** The page's heading: the lesson's concept, where it has one. */
function lessonHeading(bp: SessionView["blueprint"] | undefined, summary: SessionSummary | null): string {
  if (bp?.focus) return bp.focus.title;
  if (summary) return "Lesson complete";
  return "Lesson";
}

/** Asks from the Notebooks page to show a note that were already handled (by `seq`). */
const handledShows = new Set<number>();

/** A study session: warm-up reviews → lesson → check understanding → practice → wrap-up. */
export function Session({ slug, goalStatement, conceptId = null, conceptTitle = null, context = null, showNote = null, onExit, onGoalStarted, onOpenGoal, onWorksheet, onQueueChanged }: Props) {
  const costs = useActionEstimates();
  const [session, setSession] = useState<SessionView | null>(null);
  const [dueCards, setDueCards] = useState<DueCard[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [prep, setPrep] = useState<PrepareProgress | null>(null);
  const [step, setStepState] = useState<SessionStep | null>(null);
  // The furthest step reached: every step up to it stays one click away, back and forth.
  const [reached, setReached] = useState<SessionStep | null>(null);
  // Returning to Check re-reads the session first, so its questions start from the saved results
  // (they're shown only once it's back, so nothing the learner types is replaced).
  const [rereading, setRereading] = useState(false);
  const [items, setItems] = useState<PracticeItem[]>([]);
  const [reviewItems, setReviewItems] = useState<PracticeItem[]>([]);
  const [reflection, setReflection] = useState("");
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [usage, setUsage] = useState<api.UsageTotals | null>(null);
  const panels = useSidePanels();
  const { tutorOpen, setTutorOpen, graph, setGraph, notes, setNotes } = panels;
  const { notebookId, saved, lessonText, setSavedSeq, added, setAdded } = useGoalNotes(slug, notes);
  /** Keep a tutor reply as a note, titled with the question it answered and linked to this session. */
  async function keepReply(question: string, reply: string, about: string | null) {
    if (!notebookId || !session) return;
    const focus = session.blueprint.focus;
    await api.addNote(notebookId, {
      title: (question || "From your tutor").replace(/\s+/g, " ").slice(0, 200),
      doc: api.textToDoc(reply),
      // The passage the question was about travels with the answer; the note says these are the tutor's words.
      ...(about ? { quote: about.slice(0, 4000) } : {}),
      origin: { kind: "session", label: focus?.title ?? goalStatement, sessionId: session.id, by: "tutor", ...(focus ? { conceptId: focus.conceptId } : {}) },
    });
    setNotes((n) => (n.open ? { ...n, refresh: n.refresh + 1 } : n));
  }
  /** A note on a highlighted passage was saved (NB5). */
  function noted(note: { id: number; notebookId: number }) {
    setNoting(null);
    // Saved to another notebook than this goal's: it can't be opened in the notes beside the session.
    setAdded({ noteId: note.id, here: note.notebookId === notebookId });
    // An open notes panel shows it at once, and the passage is marked.
    setNotes((n) => ({ ...n, refresh: n.refresh + 1 }));
  }
  const { quote, setQuoteText, quoteIsProblem, setQuoteIsProblem, setQuote, pick, setPick, noting, setNoting, reporting, setReporting } = useHighlight();
  /** A problem's Ask the tutor: the tutor opens with the problem quoted, as with a highlight. */
  const askAbout = (text: string) => {
    // (As long as the tutor's request takes; a longer problem is put to it from its start.)
    setQuoteText(text.slice(0, 6000));
    setQuoteIsProblem(true);
    panels.showTutor();
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [makingSheet, setMakingSheet] = useState(false);
  /** What the tutor offered, when the form was opened from its reply. */
  const [sheetOffer, setSheetOffer] = useState<OfferedWorksheet | null>(null);
  // Until the first status check returns, show nothing alarming (not "Couldn't prepare").
  const [loaded, setLoaded] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  function adopt(s: SessionView) {
    setSession(s);
    if (s.blueprint.chosen && s.blueprint.focus) chosenRef.current = s.blueprint.focus.conceptId;
    // The session's own focus is the one retries keep (none, if it has none).
    contextRef.current = s.blueprint.context ?? null;
    if (s.blueprint.context) setFocusText(s.blueprint.context);
    setItems(s.items);
    setReviewItems(s.reviewItems ?? []);
    if (s.status === "active") {
      const current = s.progress.step ?? "learn";
      setStepState(current);
      setReached(laterStep(s.progress.reached, current));
    }
  }

  // The concept this page is about when the learner chose it ("Study"): every retry, "new session"
  // and regenerate stays on it rather than falling back to the roadmap's next concept.
  const chosenRef = useRef<string | null>(conceptId);
  // The focus the learner typed: kept across retries the same way; edited before a new session.
  const contextRef = useRef<string | null>(context?.trim() || null);
  const [focusText, setFocusText] = useState(context ?? "");
  const [different, setDifferent] = useState(false);
  // A focus was typed, but a session is already under way: say so rather than drop it silently.
  const [focusNote, setFocusNote] = useState(false);
  /** A new session with the focus as typed now. */
  const remake = () => {
    contextRef.current = focusText.trim() || null;
    setDifferent(false);
    void prepare(true);
  };

  async function prepare(regenerate = false, chosen: string | null = chosenRef.current) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPreparing(true);
    setCancelled(false);
    setConfirmNew(false);
    setError(null);
    setPrep(null);
    if (regenerate) {
      // Show the preparing state right away; the old session is replaced on the gateway.
      setSession(null);
      setItems([]);
      setReviewItems([]);
      setStepState(null);
      setReached(null);
    }
    try {
      await api.prepareSession(
        slug,
        (e) => {
          if (e.type === "progress") setPrep(e.progress);
          else if (e.type === "done") adopt(e.session);
          else if (e.type === "cancelled") setCancelled(true);
          else setError(e.message);
        },
        ctrl.signal,
        regenerate,
        chosen,
        contextRef.current,
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setPreparing(false);
      setCancelling(false);
    }
  }

  /** Stop preparing: the gateway aborts the model calls and discards the half-made session. */
  async function cancel() {
    setCancelling(true);
    try {
      const r = await api.cancelPreparation(slug);
      if (!r.cancelled) {
        // Nothing was running on the gateway (e.g. it just finished); stop listening.
        abortRef.current?.abort();
        setCancelled(true);
        setCancelling(false);
      }
    } catch (e) {
      setError((e as Error).message);
      setCancelling(false);
    }
  }

  useEffect(() => {
    api
      .getSession(slug)
      .then((st) => {
        setLoaded(true);
        setDueCards(st.dueCards);
        const current = usable(st.session) ? st.session! : null;
        const focus = current?.blueprint.focus?.conceptId ?? null;
        const asked = contextRef.current;
        if ((conceptId && focus !== conceptId) || (asked && current?.blueprint.context !== asked)) {
          // Another concept: its lesson opens, and the one under way is set aside where it is (PK1).
          // A new focus alone doesn't interrupt a lesson under way.
          if (current?.status === "active" && !(conceptId && focus !== conceptId)) {
            setFocusNote(true);
            adopt(current);
          } else void prepare();
        } else if (current) adopt(current);
        // Opened to show a note's passage (NB6b): the lesson it was in is gone, so nothing is prepared in its place.
        else if (showNote) setShowGone(true);
        else void prepare();
        // While new material is prepared, the warm-up reviews keep the learner busy. A lesson that is
        // ready shows what it holds first (the warm-up among it), and starts with the warm-up.
        if (st.dueCards.length && !usable(st.session)) setStepState("warmup");
      })
      .catch((e: Error) => {
        setLoaded(true);
        setError(e.message);
      });
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const steps = lessonSteps(dueCards, session, items, step);

  /** The practice problems are made: the page takes them, and nothing else on it is replaced. */
  async function takePractice() {
    if (!session) return;
    const fresh = (await api.getSession(slug)).session;
    if (fresh?.id !== session.id) return;
    setSession((now) => (now?.id === fresh.id ? { ...now, practicePending: false, reviewConcept: fresh.reviewConcept ?? null } : now));
    setItems(fresh.items);
    setReviewItems(fresh.reviewItems ?? []);
  }
  // Getting to Practice (Continue, its place in the lesson's header, or coming back to a lesson left there) has the
  // problems made, through the queue (PQ1): they go on being made if the page is left.
  const atPractice = step === "practice" && session?.status === "active";
  const practiceQueue = usePracticeQueue({ sessionId: session?.id ?? null, atPractice, pending: !!session?.practicePending, onReady: takePractice, onChanged: onQueueChanged });

  async function go(next: SessionStep) {
    setStepState(next);
    setReached((r) => laterStep(r, next));
    window.scrollTo({ top: 0 });
    if (session?.status !== "active") return;
    void api.setStep(session.id, next).catch(() => {});
    // Check answers and teach-backs are saved on the gateway as they're graded: re-read them when coming back.
    if (next === "check") {
      const id = session.id;
      setRereading(true);
      api
        .getSession(slug)
        .then((st) => {
          if (st.session?.id === id) setSession(st.session);
        })
        .catch(() => {})
        .finally(() => setRereading(false));
    }
  }

  async function start(first: SessionStep) {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.startSession(session.id);
      adopt(r.session);
      await go(first);
    } catch (e) {
      const msg = (e as Error).message;
      // Replaced while this page was open (prepared again in the background): show the one there is now.
      if (/out of date|isn't ready/.test(msg)) void prepare();
      else setError(msg);
    } finally {
      setBusy(false);
    }
  }

  function nextAfter(s: SessionStep): SessionStep {
    const i = steps.indexOf(s);
    return steps[Math.min(steps.length - 1, i + 1)]!;
  }

  async function finish() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.completeSession(session.id, reflection.trim() || null);
      setSummary(r.summary);
      setUsage(r.usage);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const bp = session?.blueprint;
  const active = session?.status === "active";
  // The open tool is a panel docked beside the lesson (D88): the page makes room for the one that is shown.
  const tools = active && !summary;
  const notesShown = !!session && !!notebookId && notes.open;
  const panelOpen = (tools && (tutorOpen || graph.open)) || notesShown;
  const panel = useLessonPanel(panelOpen);
  /** A note whose passage is to be shown once the explanation is on the page. */
  const [pendingShow, setPendingShow] = useState<number | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  /** More check questions while checking (CK2). */
  async function addChecks() {
    if (!session || moreBusy) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const r = await api.moreChecks(session.id, 2);
      // Only the questions change: the answers being written to the others stay as they are.
      setSession((now) => (now && now.id === r.session.id ? { ...now, lesson: r.session.lesson } : now));
    } catch (e) {
      setMoreError((e as Error).message);
    } finally {
      setMoreBusy(false);
    }
  }
  /** Opened to show a note whose lesson is no longer under way. */
  const [showGone, setShowGone] = useState(false);
  // Asked for from the Notebooks page: this lesson, if it is the one the note was made in. Each ask is
  // handled once: coming back to the lesson later doesn't take the learner back to the passage.
  useEffect(() => {
    if (!showNote || !session || handledShows.has(showNote.seq)) return;
    handledShows.add(showNote.seq);
    if (showNote.sessionId !== session.id || session.status !== "active") return setShowGone(true);
    setPendingShow(showNote.noteId);
    if (step !== "learn") void go("learn");
  }, [showNote?.seq, session?.id]);
  const openNote = panels.openNote;
  // Passages saved from this lesson's text (here, or in an earlier lesson on the same concept) are marked in it.
  const here = saved.filter((n) => n.quote && n.origin?.kind === "session" && (n.origin.sessionId === session?.id || (!!bp?.focus && n.origin.conceptId === bp.focus.conceptId)));
  const marks = useNoteMarks(
    lessonText,
    // Only a passage highlighted in this explanation's own text is reported when it can't be found: one from a
    // question, or from an earlier lesson on the concept, was never in it.
    here.map((n) => ({ id: n.id, quote: n.quote, text: n.origin?.by === "tutor" ? "" : n.text, anchor: n.origin?.anchor ?? null, expected: !!n.origin?.anchor && n.origin.sessionId === session?.id })),
    { onOpen: openNote, version: `${session?.id}:${step}:${fingerprint(JSON.stringify(session?.lesson ?? null))}:${rereading}` },
  );

  // Once the explanation's marks are placed, the passage asked for is brought into view and pointed out.
  // The notes may arrive after the lesson: it is tried again as marks are placed, for a few seconds.
  useEffect(() => {
    if (pendingShow === null) return;
    if (step !== "learn") return;
    const t = setTimeout(() => {
      if (marks.reveal(pendingShow)) setPendingShow(null);
    }, 150);
    const giveUp = setTimeout(() => {
      setPendingShow(null);
      setShowMissed(true);
    }, 4000);
    return () => {
      clearTimeout(t);
      clearTimeout(giveUp);
    };
  }, [pendingShow, step, marks.marked]);
  /** A note's passage was asked for but isn't in this explanation. */
  const [showMissed, setShowMissed] = useState(false);

  /** An answer was graded from the phone: the lesson is read again, so its result shows here too. */
  function phoneGraded() {
    void api
      .getSession(slug)
      .then((st) => {
        const fresh = st.session;
        if (!fresh) return;
        // Only the saved results change: each check question takes its own new one (see CheckQuestion), and the
        // problems their new attempts. Nothing being written here is touched, and the step stays.
        setSession((now) => withFreshChecks(now, fresh));
        setItems((now) => freshProblems(now, fresh.items));
        setReviewItems((now) => freshProblems(now, fresh.reviewItems));
      })
      .catch(() => {});
  }

  /** The warm-up's cards are rated: on to the lesson's first step, or to the wait for the lesson if it isn't ready. */
  function warmupDone() {
    const after = nextAfter("warmup");
    setDueCards([]);
    if (!usable(session)) setStepState(null);
    else if (active) void go(after);
    else void start(after);
  }

  /** A check question was graded: its result replaces the one the page had for it. */
  function checkAnswered(r: CheckResult) {
    setSession((now) => (now ? { ...now, progress: { ...now.progress, checks: [...now.progress.checks.filter((c) => c.index !== r.index), r] } } : now));
  }

  /** Ask the tutor about the selection. */
  function askPicked(picked: Picked) {
    setQuote(picked.text);
    setPick(null);
    panels.showTutor();
    window.getSelection()?.removeAllRanges();
  }
  /** Note the selection. */
  function notePicked(picked: Picked) {
    // Where in the explanation it is, worked out now (the selection is still there): its mark is found again by it.
    const sel = window.getSelection();
    const anchor = lessonText.current && sel && sel.rangeCount > 0 && lessonText.current.contains(sel.anchorNode) && lessonText.current.contains(sel.focusNode) ? anchorOf(lessonText.current, sel.getRangeAt(0)) : null;
    setNoting({ text: picked.text, x: picked.mid, top: picked.top, bottom: picked.bottom, anchor });
    setPick(null);
  }
  /** Report the selection as wrong. */
  function reportPicked(picked: Picked) {
    setReporting({ text: picked.text, x: picked.mid, top: picked.top, bottom: picked.bottom });
    setPick(null);
  }
  /** Graph the selection, a formula. */
  function graphPicked(picked: Picked) {
    setGraph((g) => ({ open: true, start: picked.text, seq: g.seq + 1 }));
    setPick(null);
    setTutorOpen(false);
    setNotes((n) => ({ ...n, open: false }));
    window.getSelection()?.removeAllRanges();
  }

  /** Show the passage a note was made on, from the notes beside the lesson; what is returned says why it can't be. */
  function showPassage(note: api.NoteSummary): string | void {
    // A passage of this lesson: the explanation, at the passage.
    if (note.origin?.kind === "session" && note.origin.sessionId === session?.id) {
      // Highlighted in a question or a problem rather than the explanation: that has no place to show it in.
      if (!note.origin.anchor) return "This was highlighted outside the explanation: in a question of this lesson, or in your conversation with the tutor.";
      if (step === "learn" && marks.reveal(note.id)) return;
      setShowMissed(false);
      setPendingShow(note.id);
      if (step !== "learn") void go("learn");
      return;
    }
    if (note.origin?.kind === "session") return "That passage is from an earlier lesson, which is finished. It is kept in the note.";
    return "That passage is in a document: open it from the Notebooks page or the goal's resources.";
  }

  /** The middle of the page: the step the lesson is at, or what stands in for it while there is none. */
  function stepBody(phoneButton: ReactNode) {
    if (summary) return summaryPanel({ summary, usage, refresh: bp?.refresh, onExit });
    if (step === "warmup" && dueCards.length > 0) {
      return warmupStep({ slug, cards: dueCards, preparing, prep, cancelling, onDone: warmupDone, onCancel: () => void cancel() });
    }
    if (!loaded) return <p className="muted thinking">Loading your lesson</p>;
    if (!usable(session)) {
      return preparingPanel({ preparing, cancelling, cancelled, prep, problem: error ?? session?.error ?? "Something went wrong.", cost: costs?.session, onCancel: () => void cancel(), onPrepare: () => void prepare() });
    }
    const current = session!;
    if (!active) {
      return lessonOverview({ session: current, dueCards, items, reviewItems, busy, different, focusText, cost: costs?.session, onStart: () => void start(steps[0] ?? "wrapup"), onDifferent: () => setDifferent(!different), onFocusText: setFocusText, onRemake: remake });
    }
    if (step === "learn" && current.lesson) {
      const practiceNext = nextAfter("learn") === "practice" && current.practicePending;
      return learnStep({ session: current, lesson: current.lesson, lessonText, missing: marks.missing.length, practiceNext, practiceCost: costs?.practice, onNext: () => void go(nextAfter("learn")) });
    }
    if (step === "check" && current.lesson && rereading) return <p className="muted thinking">Loading your answers</p>;
    if (step === "check" && current.lesson) {
      const practiceNext = nextAfter("check") === "practice" && current.practicePending;
      return checkStep({ session: current, lesson: current.lesson, phoneButton, moreBusy, moreError, moreCost: costs?.moreChecks, practiceNext, practiceCost: costs?.practice, onAsk: askAbout, onAnswered: checkAnswered, onMore: () => void addChecks(), onNext: () => void go(nextAfter("check")) });
    }
    if (step === "practice") {
      return practiceStep({
        session: current,
        phoneButton,
        status: practiceQueue.status,
        cost: costs?.practice,
        items,
        reviewItems,
        onRetry: practiceQueue.retry,
        onItem: (u) => setItems((now) => now.map((x) => (x.id === u.id ? u : x))),
        onReviewItem: (u) => setReviewItems((now) => now.map((x) => (x.id === u.id ? u : x))),
        onAsk: askAbout,
        onWrapUp: () => void go("wrapup"),
      });
    }
    return wrapUpStep({ session: current, items, reflection, busy, cost: costs?.finish, onReflection: setReflection, onFinish: () => void finish() });
  }

  return (
    <PhoneAnswers
      target={session && active && !summary ? `/api/sessions/${session.id}` : null}
      onGraded={phoneGraded}
    >
    {(phoneButton) => (
    <section className={`page session workspace ${panelOpen ? "with-tutor" : ""}`}>
      <div className="page-head">
        <div className="head-row">
          <button type="button" className="btn ghost small" onClick={onExit}>← {goalStatement}</button>
        </div>
        {/* The lesson's tools, in a strip down the side: each with its icon and name. */}
        {session && (tools || notebookId) && (
          <LessonRail
            tools={tools}
            notebookId={notebookId}
            worksheet={!!bp?.focus && bp.practiceCount > 0}
            tutorOpen={tutorOpen}
            notesOpen={notes.open}
            graphOpen={graph.open}
            onTutor={panels.toggleTutor}
            onNotes={panels.toggleNotes}
            onGraph={panels.toggleGraph}
            onWorksheet={() => { setSheetOffer(null); setMakingSheet(true); }}
            onNewLesson={() => setConfirmNew(true)}
          />
        )}
        <h1>{lessonHeading(bp, summary)}</h1>
        {bp?.refresh && !summary && <span className="badge soft">Refresher</span>}
        {bp?.focus && <p className="lede"><InlineText text={bp.focus.masteryCriteria} /></p>}
        {!summary && step && <SessionSteps steps={steps} step={step} reached={reached} active={active} session={session} items={items} reviewItems={reviewItems} practiceCost={costs?.practice} onGo={(s) => void go(s)} />}
      </div>

      {/* When no session could be prepared, the panel below says why: once is enough. */}
      {error && (usable(session) || preparing) && <p className="alert error" role="alert">{error}</p>}
      {showGone && <p className="alert muted-alert" role="status">The lesson that note was made in is finished, so its passage can't be shown. The note is kept in your notebook.</p>}
      {showMissed && <p className="alert muted-alert" role="status">That passage isn't in this explanation any more. The note is kept in your notebook.</p>}
      {focusNote && active && !summary && (
        <p className="alert muted-alert" role="status">
          You're partway through this lesson, so your focus wasn't applied. Use "New lesson…" to start one with it.
        </p>
      )}

      {makingSheet && bp?.focus && (
        <WorksheetMaker slug={slug} concepts={[{ id: bp.focus.conceptId, title: bp.focus.title }]} stay preset={sheetOffer} onOpen={onWorksheet} onClose={() => setMakingSheet(false)} />
      )}
      {confirmNew && active && !summary && <NewLessonConfirm focusText={focusText} cost={costs?.session} onFocusText={setFocusText} onRemake={remake} onKeep={() => setConfirmNew(false)} />}

      {stepBody(phoneButton)}

      {session && active && !summary && pick && (
        <SelectionButtons pick={pick} notebookId={notebookId} noting={!!noting} canReport={!!session.lesson && pick.lesson && !reporting} onAsk={askPicked} onNote={notePicked} onReport={reportPicked} onGraph={graphPicked} />
      )}
      {reporting && session && (
        <ReportProblem
          key={reporting.text}
          sessionId={session.id}
          quote={reporting.text}
          at={reporting}
          estimate={costs?.report}
          onDone={(next) => setSession((now) => (now && now.id === next.id ? { ...now, lesson: next.lesson, reports: next.reports ?? [] } : now))}
          onClose={() => setReporting(null)}
        />
      )}
      <NoteChoices at={marks.choices} onOpen={openNote} onClose={marks.closeChoices} />
      {marks.tip && <div className="note-mark-tip" role="tooltip" style={{ left: Math.max(8, Math.min(marks.tip.x + 12, window.innerWidth - 300)), top: Math.min(marks.tip.y + 18, window.innerHeight - 110) }}>{marks.tip.text}</div>}
      {noting && notebookId && session && (
        <HighlightNote
          key={noting.text}
          quote={noting.text}
          at={noting}
          notebookId={notebookId}
          origin={{ kind: "session", label: session.blueprint.focus?.title ?? goalStatement, sessionId: session.id, ...(session.blueprint.focus ? { conceptId: session.blueprint.focus.conceptId } : {}), ...(noting.anchor ? { anchor: noting.anchor } : {}) }}
          onSaved={noted}
          onCancel={() => setNoting(null)}
        />
      )}
      {added && (
        <NoteAddedToast
          added={added}
          onOpen={(noteId) => {
            panels.openAddedNote(noteId);
            setAdded(null);
          }}
        />
      )}
      {panelOpen && <PanelResizer {...panel} />}
      {session && notebookId && notes.open && (
        <NotesDrawer notebookId={notebookId} notes={notes} notFound={marks.missing} onClose={() => setNotes((n) => ({ ...n, open: false }))} onChanged={() => setSavedSeq((n) => n + 1)} onShow={showPassage} />
      )}
      {session && active && !summary && graph.open && <GraphDrawer graph={graph} onClose={() => setGraph((g) => ({ ...g, open: false }))} />}
      {session && active && (
        <TutorDrawer
          formulas={writesFormulas(session)}
          initial={session.messages}
          send={(q, onDelta, o) => api.askTutor(session.id, q, onDelta, undefined, o.graded, o.onChecking, o.quote, o.problem)}
          concept={bp?.focus?.title ?? null}
          slug={slug}
          onGoalStarted={onGoalStarted}
          onOpenGoal={onOpenGoal}
          {...(bp?.focus && bp.practiceCount > 0 ? { onWorksheet: (offer: OfferedWorksheet) => { setSheetOffer(offer); setMakingSheet(true); } } : {})}
          open={tutorOpen && !summary}
          onClose={() => setTutorOpen(false)}
          quote={quote}
          quoteIsProblem={quoteIsProblem}
          onClearQuote={() => setQuoteText(null)}
          onRestoreQuote={setQuoteText}
          {...(notebookId ? { onKeep: keepReply } : {})}
        />
      )}
    </section>
    )}
    </PhoneAnswers>
  );
}
