import { BeingMadePanel } from "./BeingMadePanel.tsx";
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
import { useQueue } from "./queueContext.ts";
import type { OfferedWorksheet } from "./suggested.ts";
import { TutorDrawer } from "./TutorDrawer.tsx";
import { checkStep } from "./session/checkStep.tsx";
import { GraphDrawer, NotesDrawer, SketchbookDrawer } from "./session/drawers.tsx";
import { learnStep } from "./session/learnStep.tsx";
import { keepReadings, useFetchingReadings } from "./courseDownload.ts";
import { guidedStep, lessonReadings } from "./session/guidedStep.tsx";
import { LessonModeChoice, LessonOtherWay } from "./session/LessonModeChoice.tsx";
import { LessonReading } from "./session/LessonReading.tsx";
import { pagePicture, sendsPicture } from "./PdfPages.tsx";
import { costText } from "./CostEstimate.tsx";
import { LessonBeingBuilt } from "./session/LessonBeingBuilt.tsx";
import { lessonOverview } from "./session/lessonOverview.tsx";
import { LessonRail } from "./session/LessonRail.tsx";
import { NewLessonDialog, NewLessonLine, replacementOf } from "./session/NewLesson.tsx";
import { NoteAddedToast } from "./session/NoteAddedToast.tsx";
import { itemProgress } from "./queueItems.ts";
import { lessonBuildStatus, lessonOpening } from "./session/opening.ts";
import { freshProblems, withFreshChecks } from "./session/phoneGrades.ts";
import { practiceStep } from "./session/practiceStep.tsx";
import { preparingPanel } from "./session/preparingPanel.tsx";
import { SelectionButtons } from "./session/SelectionButtons.tsx";
import { SessionSteps } from "./session/SessionSteps.tsx";
import { MadeLine } from "./HowMade.tsx";
import { useLessonVersions } from "./session/LessonVersions.tsx";
import { laterStep, lessonSteps, usable, writesFormulas } from "./session/steps.ts";
import { summaryPanel } from "./session/summaryPanel.tsx";
import { useGoalNotes } from "./session/useGoalNotes.ts";
import { useHighlight, type Picked } from "./session/useHighlight.ts";
import { useSidePanels, type GraphPanelState } from "./session/useSidePanels.ts";
import { warmupStep } from "./session/warmupStep.tsx";
import { wrapUpStep } from "./session/wrapUpStep.tsx";
import { lessonRejoin } from "./session/lessonRejoin.ts";
import { HomeworkModal } from "./Homework.tsx";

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
  /** Open a lesson the queue built (the one to replace this one, RM1). */
  onStartQueued: (item: api.QueueItem) => void;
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
/** The lesson's conversation with the tutor as saved, read again after a Stop; null when the lesson open is another. */
async function lessonMessages(slug: string, sessionId: string): Promise<SessionView["messages"] | null> {
  const session = await lessonNow(slug, sessionId);
  return session?.messages ?? null;
}

/** The lesson as kept, when it is still the one open; null when another is. */
async function lessonNow(slug: string, sessionId: string): Promise<SessionView | null> {
  const { session } = await api.getSession(slug);
  if (session?.id !== sessionId) return null;
  return session;
}

export function Session({ slug, goalStatement, conceptId = null, conceptTitle = null, context = null, showNote = null, onExit, onGoalStarted, onOpenGoal, onWorksheet, onQueueChanged, onStartQueued }: Props) {
  const costs = useActionEstimates();
  const [session, setSession] = useState<SessionView | null>(null);
  /** This lesson's homework, in its window (HW1a). */
  const [homeworkOpen, setHomeworkOpen] = useState(false);
  // Another lesson (the next one taken in this page) starts with it closed.
  const homeworkLesson = session?.blueprint.focus?.conceptId ?? null;
  useEffect(() => setHomeworkOpen(false), [homeworkLesson]);
  // The lesson as the tutor changed it, or a version brought back (LC1): its text and its versions.
  const lessonChanged = (next: SessionView) => setSession((now) => (now && now.id === next.id ? { ...now, lesson: next.lesson, versions: next.versions ?? [] } : now));
  const versions = useLessonVersions(session, lessonChanged);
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
      doc: await api.noteDoc(reply),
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
  /** One of the lesson's resources, read in the lesson's column with the tutor beside it (RL1a). */
  const [readingChosen, setReadingOpen] = useState<{ id: number; title: string; locator: string | null } | null>(null);
  /** A guided lesson's readings (GU1b): its body, the first open until another is chosen. */
  const guidedReadings = session?.lesson?.guided ? lessonReadings(session) : [];
  // Another session (a lesson built again, the next one): its own readings.
  useEffect(() => setReadingOpen(null), [session?.id]);
  /** Turns asked from the phone (PT1): the tutor follows the newest. */
  const [tutorLook, setTutorLook] = useState(0);
  /** The lesson is being set up the other way (GU2): Start waits. */
  const [switching, setSwitching] = useState(false);
  const readingOpen = readingChosen ?? (guidedReadings[0] ? { id: guidedReadings[0].id, title: guidedReadings[0].title, locator: guidedReadings[0].locator ?? null } : null);
  /** A quote of the tutor's from it, to open it at (RL1b); `seq` goes there again. */
  const [readingFind, setReadingFind] = useState<{ quote: string; seq: number } | null>(null);
  /** Where the learner is in it: the block of its copy at the top of the view, told to the tutor with a question. */
  const readingPlace = useRef<number | null>(null);
  /** On a course PDF shown as its pages (GU1a): the page at the top of the view, told to the tutor instead. */
  const readingPage = useRef<number | null>(null);
  /** The quote for the tutor was selected in the reading, not the lesson. */
  const [quoteFromReading, setQuoteFromReading] = useState(false);
  /** The reading's Explain simply: the tutor asks at once. */
  const [askNow, setAskNow] = useState<{ question: string; seq: number } | null>(null);
  /** A numbered quote in a reply (RL1b): the reading opened in the lesson at its words, if it is one of the lesson's resources. */
  function openQuote(sourceId: number, quote: string) {
    const lessonSources = [...(session?.sources ?? []), ...(session?.reading ? [session.reading] : [])];
    const source = lessonSources.find((s) => s.id === sourceId && s.copy);
    if (!source) return;
    if (step !== "learn") void go("learn");
    if (readingOpen?.id !== source.id) readingPlace.current = readingPage.current = null;
    setReadingOpen({ id: source.id, title: source.title, locator: source.locator ?? null });
    setReadingFind((f) => ({ quote, seq: (f?.seq ?? 0) + 1 }));
  }
  /**
   * The reading open, as a question is asked with it: where in it, and the PDF page on screen as a picture when the
   * tutor should see it (GU3b): a scan's, or one whose figures are asked about.
   */
  function readingAsked(question: string, quoted: boolean) {
    const open = readingOpen!;
    const page = readingPage.current;
    const scan = [...(session?.sources ?? []), ...(session?.reading ? [session.reading] : [])].some((s) => s.id === open.id && s.scan);
    const picture = page && sendsPicture(question, scan) ? pagePicture(page) : null;
    return { sourceId: open.id, block: readingPlace.current, page, picture, quoted };
  }
  /** A selection in the reading, taken to the tutor: to ask about it, or explained simply at once. */
  function askFromReading(text: string, explain: boolean) {
    setQuote(text.slice(0, 6000));
    setQuoteFromReading(true);
    panels.showTutor();
    if (explain) setAskNow((a) => ({ question: "Explain this simply.", seq: (a?.seq ?? 0) + 1 }));
  }
  /** A problem's Ask the tutor: the tutor opens with the problem quoted, as with a highlight. */
  const askAbout = (text: string) => {
    // (As long as the tutor's request takes; a longer problem is put to it from its start.)
    setQuoteText(text.slice(0, 6000));
    setQuoteIsProblem(true);
    setQuoteFromReading(false);
    panels.showTutor();
  };
  /**
   * A graph's Ask the tutor (GC6): the tutor opens with the graph quoted. What was typed, its range and its sliders
   * stay the graph's, to come back to when the graph is opened again.
   */
  const askAboutGraph = (block: string, now: NonNullable<GraphPanelState["view"]> & { text: string }) => {
    setGraph((g) => ({ ...g, start: now.text, seq: g.seq + 1, view: { range: now.range, sliders: now.sliders } }));
    setQuoteText(block.slice(0, 6000));
    setQuoteIsProblem(false);
    setQuoteFromReading(false);
    panels.showTutor();
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [makingSheet, setMakingSheet] = useState(false);
  /** What the tutor offered, when the form was opened from its reply. */
  const [sheetOffer, setSheetOffer] = useState<OfferedWorksheet | null>(null);
  // Until the first status check returns, show nothing alarming (not "Couldn't prepare").
  const [loaded, setLoaded] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  function adopt(s: SessionView) {
    setSession(s);
    setItems(s.items);
    setReviewItems(s.reviewItems ?? []);
    if (s.status === "active") {
      const current = s.progress.step ?? "learn";
      setStepState(current);
      setReached(laterStep(s.progress.reached, current));
    }
  }

  // A focus was typed, but a session is already under way: say so rather than drop it silently.
  const [focusNote, setFocusNote] = useState(false);

  /**
   * Take the lesson from the gateway as it stands (QL1): one that is built comes off the shelf, one being prepared
   * outside the queue is joined, and with nothing new to teach the session is reviews alone. No lesson is written
   * for this: one that has to be written goes through the queue (`build`). If what was to be taken is gone by now,
   * the gateway says the lesson isn't ready, and the page works out again what to do (once: `again`).
   */
  async function take(concept: string | null, focus: string | null, again = false) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPreparing(true);
    setCancelled(false);
    setError(null);
    setPrep(null);
    try {
      await api.prepareSession(
        slug,
        (e) => {
          if (e.type === "progress") setPrep(e.progress);
          else if (e.type === "done") adopt(e.session);
          else if (e.type === "cancelled") setCancelled(true);
          else if (!again && /isn't ready/.test(e.message)) void open(true);
          else setError(e.message);
        },
        ctrl.signal,
        concept,
        focus,
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setPreparing(false);
      setCancelling(false);
    }
  }

  // The lesson this page asked the queue for (QL1): its item is followed here, as the toast follows it everywhere.
  const { queue, queueChanged } = useQueue();
  const [followed, setFollowed] = useState<string | null>(null);
  const building = lessonBuildStatus(followed, queue);
  const followedItem = queue?.items.find((i) => i.id === followed) ?? null;
  const followedProgress = queue && followedItem ? itemProgress(queue, followedItem) : null;
  const onItsWay = !!building && building.kind !== "failed" && building.kind !== "stopped";

  /** The concept whose readings are being downloaded before its lesson is built (GU4), and what is being done. */
  const [fetchingFor, setFetchingFor] = useState<string | null>(null);
  const fetching = useFetchingReadings().get(fetchingFor ?? "") ?? null;

  /** Have the lesson built through the queue, at its front, and follow its item on this page. */
  async function build(concept: string, focus: string | null) {
    // Its course readings first (GU4): the lesson is made from them, and shows them.
    setFetchingFor(concept);
    try {
      await keepReadings(slug, concept);
      const { item, ...view } = await api.queueLessonFirst(slug, concept, focus);
      queueChanged(view);
      setFollowed(item.id);
    } finally {
      setFetchingFor(null);
    }
  }

  // Another lesson in place of this one (RM1): asked for in its dialog, and followed in a line over this one.
  const [askingNew, setAskingNew] = useState(false);
  const replacement = session && usable(session) ? replacementOf(queue, slug, session) : null;
  // This lesson is itself a new one, opened and not started: the queue replaces it at once, and the page waits for the next.
  const replacedAtOnce = session?.status === "ready" && !!queue?.items.some((i) => i.sessionId === session.id && i.rebuild);
  /** What was asked for in place of a lesson replaced at once: asked for again, as it was, if it isn't built. */
  const [askedInstead, setAskedInstead] = useState<{ concept: string; focus: string | null; prompt?: api.PromptChoice | undefined } | null>(null);
  async function queueRebuild(concept: string, focus: string | null, prompt?: api.PromptChoice): Promise<string> {
    // (A prompt chosen writes a lesson of its own, without the reading as its body.)
    if (!prompt) await keepReadings(slug, concept);
    const { item, ...view } = await api.rebuildLesson(slug, concept, focus, prompt);
    queueChanged(view);
    return item.id;
  }
  /** Have it built through the queue (QL1). Returns why it was refused, or null. */
  async function rebuild(focus: string | null, prompt?: api.PromptChoice): Promise<string | null> {
    const concept = session?.blueprint.focus?.conceptId;
    if (!concept) return null;
    try {
      const id = await queueRebuild(concept, focus, prompt);
      if (replacedAtOnce) {
        setSession(null);
        setAskedInstead({ concept, focus, prompt });
        setFollowed(id);
      }
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }
  /** "Try again" on a page with no lesson: the one asked for in place of the last, else whatever the page was opened for. */
  function tryAgain() {
    if (!askedInstead) return void open();
    const { concept, focus, prompt } = askedInstead;
    setError(null);
    queueRebuild(concept, focus, prompt).then(setFollowed, (e: Error) => {
      setFollowed(null);
      setError(e.message);
    });
  }

  /**
   * Work out what the page shows (when it is opened, and on every "Try again"): the goal's lesson, one taken as it
   * stands, or one built through the queue. Returns what the gateway said of the goal's lesson, or null if it failed.
   * `again`: asked by `take`, whose lesson wasn't there to take.
   */
  async function open(again = false): Promise<api.SessionState | null> {
    setError(null);
    setCancelled(false);
    setFollowed(null);
    setAskedInstead(null);
    try {
      const [state, view] = await Promise.all([api.getSession(slug), api.getLessonQueue()]);
      const opening = lessonOpening(state, view, { slug, conceptId, context: context?.trim() || null, forNote: !!showNote });
      if (opening.kind === "show") {
        setFocusNote(opening.focusNotApplied);
        adopt(opening.session);
      } else if (opening.kind === "gone") setShowGone(true);
      else if (opening.kind === "take") void take(opening.conceptId, opening.context, again);
      // (Not waited for: its readings can take a while, and the page says so meanwhile, with the warm-up.)
      else void build(opening.conceptId, opening.context).catch((e: Error) => setError(e.message));
      return state;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }

  // The lesson the queue built is ready: the page takes it off the shelf and shows it, as the learner is here waiting.
  const takingItem = useRef<string | null>(null);
  useEffect(() => {
    if (building?.kind !== "ready" || takingItem.current === building.item.id) return;
    const item = building.item;
    takingItem.current = item.id;
    void take(item.conceptId, item.context).then(() => {
      setFollowed(null);
      onQueueChanged?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building?.kind]);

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
    void open().then((st) => {
      setLoaded(true);
      if (!st) return;
      setDueCards(st.dueCards);
      // While new material is prepared, the warm-up reviews keep the learner busy. A lesson that is
      // ready shows what it holds first (the warm-up among it), and starts with the warm-up.
      if (st.dueCards.length && !usable(st.session)) setStepState("warmup");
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
    // The reading is the learn step's: another step, and back, shows the lesson again.
    if (next !== "learn") setReadingOpen(null);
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
      // Replaced or gone out of date while this page was open: the one there is now is shown, or a new one is built
      // through the queue.
      if (/out of date|isn't ready/.test(msg)) {
        setSession(null);
        void open();
      } else setError(msg);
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
  // (One at a time: while a new one is on its way, the line over the lesson has what can be done with it. One that
  // failed can be asked for another way.)
  const newLesson = bp?.focus && (!replacement || replacement.state === "failed") ? () => setAskingNew(true) : undefined;
  const notesShown = !!session && !!notebookId && notes.open;
  const panelOpen = (tools && (tutorOpen || graph.open || panels.sketchbookOpen)) || notesShown;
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
    setReadingOpen(null);
    if (step !== "learn") void go("learn");
  }, [showNote?.seq, session?.id]);
  const openNote = panels.openNote;
  // Passages saved from this lesson's text (here, or in an earlier lesson on the same concept) are marked in it.
  const here = saved.filter((n) => n.quote && n.origin?.kind === "session" && (n.origin.sessionId === session?.id || (!!bp?.focus && n.origin.conceptId === bp.focus.conceptId)));
  const marks = useNoteMarks(
    lessonText,
    // Only a passage highlighted in this explanation's own text is reported when it can't be found: one from a
    // question, or from an earlier lesson on the concept, was never in it.
    here.map((n) => ({ id: n.id, quote: n.quote, text: n.origin?.by === "tutor" ? "" : n.text, anchor: n.origin?.anchor ?? null, expected: !!n.origin?.anchor && n.origin.sessionId === session?.id && !session?.switched })),
    { onOpen: openNote, version: `${session?.id}:${step}:${fingerprint(JSON.stringify(session?.lesson ?? null))}:${rereading}:${readingOpen?.id ?? ""}` },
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
    setQuoteFromReading(false);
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
    setGraph((g) => ({ open: true, start: picked.text, seq: g.seq + 1, view: undefined }));
    panels.setSketchbookOpen(false);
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
      if (step === "learn" && !readingOpen && marks.reveal(note.id)) return;
      // (The reading, open in the explanation's place, gives it back.)
      setReadingOpen(null);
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
    if (summary) return summaryPanel({ summary, usage, refresh: bp?.refresh, session: session ?? null, onExit });
    if (step === "warmup" && dueCards.length > 0) {
      return warmupStep({ slug, cards: dueCards, preparing, prep, cancelling, inQueue: onItsWay, fetching, onDone: warmupDone, onCancel: () => void cancel() });
    }
    if (!loaded) return <p className="muted thinking">Loading your lesson</p>;
    if (!usable(session) && fetching) return <BeingMadePanel title="Getting your lesson's reading" now={<span className="thinking">{fetching.replace(/…$/, "")}</span>} hint="Your lesson is set up around it once it is here." item={null} />;
    if (!usable(session) && fetchingFor) return <p className="muted thinking">Loading your lesson</p>;
    // Its lesson is in the queue (QL1): the page follows the item, and opens the lesson once it is built.
    if (!usable(session) && building) return <LessonBeingBuilt status={building} progress={followedProgress} taking={preparing} cost={costs?.session} onRetry={tryAgain} />;
    if (!usable(session)) {
      return preparingPanel({ preparing, cancelling, cancelled, prep, problem: error ?? session?.error ?? "Something went wrong.", cost: costs?.session, onCancel: () => void cancel(), onPrepare: tryAgain });
    }
    const current = session!;
    if (!active) {
      return lessonOverview({ session: current, dueCards, items, reviewItems, busy, onStart: () => void start(steps[0] ?? "wrapup"), onDifferent: newLesson, startHeld: switching, modeChoice: <LessonModeChoice session={current} onChanged={(next) => setSession(next)} onBusy={setSwitching} /> });
    }
    // The lesson written for the learner in place of its reading, or the reading again (GU4).
    const otherWay = <LessonOtherWay key={current.id} session={current} onBusy={setSwitching} onChanged={(next) => {
      setReadingOpen(null);
      setSession(next);
      window.scrollTo({ top: 0 });
    }} />;
    if (step === "learn" && current.lesson && readingOpen) {
      const reading = (
        <LessonReading
          guided={!!current.lesson.guided}
          source={readingOpen}
          find={readingFind}
          askCost={costs?.lessonTutor ? costText(costs.lessonTutor) : null}
          onAsk={askFromReading}
          onPlace={(block) => {
            readingPlace.current = block;
          }}
          onPage={(page) => {
            readingPage.current = page;
          }}
          onNoted={() => setNotes((n) => ({ ...n, refresh: n.refresh + 1 }))}
          onOpenNote={panels.openNote}
          onBack={() => setReadingOpen(null)}
          onNotebooks={panels.toggleNotes}
        />
      );
      if (!current.lesson.guided) return reading;
      // A guided lesson (GU1b): its reading is the lesson, under what to read; I've read it opens the check.
      const practiceNext = nextAfter("learn") === "practice" && current.practicePending;
      return guidedStep({ lesson: current.lesson, readings: guidedReadings, open: readingOpen.id, practiceNext, practiceCost: costs?.practice, reading, onPick: (s) => {
        readingPlace.current = readingPage.current = null;
        setReadingFind(null);
        setReadingOpen({ id: s.id, title: s.title, locator: s.locator ?? null });
      }, onNext: () => void go(nextAfter("learn")), phoneButton, otherWay, held: switching, band: current.band ?? null, lessonText });
    }
    if (step === "learn" && current.lesson) {
      const practiceNext = nextAfter("learn") === "practice" && current.practicePending;
      return learnStep({ session: current, lesson: current.lesson, lessonText, missing: marks.missing.length, practiceNext, practiceCost: costs?.practice, onNext: () => void go(nextAfter("learn")), onRead: (s) => {
        readingPlace.current = readingPage.current = null;
        setReadingFind(null);
        setReadingOpen({ id: s.id, title: s.title, locator: s.locator ?? null });
      }, phoneButton, otherWay });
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
      onTutorAsked={() => {
        // Asked from the phone, with a photo (PT1): the tutor opens, following the reply.
        panels.showTutor();
        setTutorLook((n) => n + 1);
      }}
      onNoted={(noteId) => panels.openAddedNote(noteId)}
    >
    {(phoneButton) => (
    <section className={`page session workspace ${panelOpen ? "with-tutor" : ""}`}>
      <div className="page-head">
        <div className="head-row">
          <button type="button" className="btn ghost small" onClick={onExit}>← {goalStatement}</button>
        </div>
        {/* The lesson's tools, in a strip down the side: each with its icon and name. */}
        {session && (tools || notebookId || bp?.focus) && (
          <LessonRail
            tools={tools}
            notebookId={notebookId}
            worksheet={!!bp?.focus && bp.practiceCount > 0}
            tutorOpen={tutorOpen}
            notesOpen={notes.open}
            graphOpen={graph.open}
            sketchbookOpen={panels.sketchbookOpen}
            onTutor={panels.toggleTutor}
            onNotes={panels.toggleNotes}
            onGraph={panels.toggleGraph}
            onSketchbook={panels.toggleSketchbook}
            onWorksheet={() => { setSheetOffer(null); setMakingSheet(true); }}
            onHomework={bp?.focus ? () => setHomeworkOpen(true) : undefined}
            onNewLesson={newLesson}
          />
        )}
        <h1>{lessonHeading(bp, summary)}</h1>
        {bp?.refresh && !summary && <span className="badge soft">Refresher</span>}
        {bp?.focus && <p className="lede"><InlineText text={bp.focus.masteryCriteria} /></p>}
        {session?.goalsChanged && <p className="hint">These goals have changed since this lesson was made; its text stays as it was.</p>}
        {!summary && step && <SessionSteps steps={steps} step={step} reached={reached} active={active && !switching} session={session} items={items} reviewItems={reviewItems} practiceCost={costs?.practice} onGo={(s) => void go(s)} />}
        {!summary && session?.lesson && <MadeLine target={{ kind: "lesson", id: session.id, what: "lesson" }} extra={versions.control} />}
      </div>

      {/* When no session could be prepared, the panel below says why: once is enough. */}
      {error && (usable(session) || preparing) && <p className="alert error" role="alert">{error}</p>}
      {showGone && <p className="alert muted-alert" role="status">The lesson that note was made in is finished, so its passage can't be shown. The note is kept in your notebook.</p>}
      {showMissed && <p className="alert muted-alert" role="status">That passage isn't in this explanation any more. The note is kept in your notebook.</p>}
      {focusNote && active && !summary && (
        <p className="alert muted-alert" role="status">
          You're partway through this lesson, so your focus wasn't applied. Finish it, and the next lesson you start can take a focus.
        </p>
      )}

      {replacement && !summary && <NewLessonLine key={replacement.id} item={replacement} onStart={onStartQueued} />}
      {askingNew && session && !summary && <NewLessonDialog slug={slug} session={session} replacedAtOnce={replacedAtOnce} estimate={costs?.session} onBuild={rebuild} onClose={() => setAskingNew(false)} />}

      {makingSheet && bp?.focus && (
        <WorksheetMaker slug={slug} concepts={[{ id: bp.focus.conceptId, title: bp.focus.title }]} stay preset={sheetOffer} onOpen={onWorksheet} onClose={() => setMakingSheet(false)} onQueued={onQueueChanged} />
      )}

      {stepBody(phoneButton)}
      {bp?.focus && <HomeworkModal key={`${slug}:${bp.focus.conceptId}`} open={homeworkOpen} slug={slug} lessons={[{ id: bp.focus.conceptId, title: bp.focus.title }]} conceptId={bp.focus.conceptId} onClose={() => setHomeworkOpen(false)} />}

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
      {versions.dialog}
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
      {session && active && !summary && graph.open && (
        <GraphDrawer graph={graph} onClose={() => setGraph((g) => ({ ...g, open: false }))} keep={{ slug, sessionId: session.id }} onAsk={askAboutGraph} />
      )}
      {session && tools && panels.sketchbookOpen && (
        <SketchbookDrawer slug={slug} sessionId={session.id} onClose={() => panels.setSketchbookOpen(false)} onGoToReply={panels.showReplyWith} />
      )}
      {session && active && (
        <TutorDrawer
          showModel
          formulas={writesFormulas(session)}
          initial={session.messages}
          send={async (q, onDelta, o) => {
            let made: api.LessonChangeMade | undefined;
            await api.askTutor(session.id, q, onDelta, o.signal, o.graded, o.onChecking, o.quote, o.problem, o.graph, (change, next) => {
              made = change;
              lessonChanged(next);
            }, o.onChanging, o.onQueued, readingOpen && step === "learn" ? readingAsked(q, !!o.quote && quoteFromReading) : null);
            return made;
          }}
          rejoin={lessonRejoin(session.id, lessonChanged, () => lessonNow(slug, session.id))}
          lookAgain={tutorLook}
          reread={() => lessonMessages(slug, session.id)}
          reveal={panels.reveal}
          estimate={costs?.lessonTutor}
          most={costs?.lessonTutorMore}
          mostWith="a drawing or a change to the lesson"
          renderChange={versions.changeLine}
          concept={bp?.focus?.title ?? null}
          slug={slug}
          onGoalStarted={onGoalStarted}
          onOpenGoal={onOpenGoal}
          {...(bp?.focus && bp.practiceCount > 0 ? { onWorksheet: (offer: OfferedWorksheet) => { setSheetOffer(offer); setMakingSheet(true); } } : {})}
          open={tutorOpen && !summary}
          onClose={() => setTutorOpen(false)}
          quote={quote}
          quoteIsProblem={quoteIsProblem}
          askNow={askNow}
          onOpenQuote={openQuote}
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
