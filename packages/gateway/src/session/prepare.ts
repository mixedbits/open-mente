import { sourcesFor, sourcesPrompt, sourceTextsFor, type LessonSource } from "../library/library.ts";
import { documentForConcept } from "../goal/document.ts";
import { courseDocumentsForConcept, isScanSource, scanPagesForConcept } from "../course/documents.ts";
import { readingsWaiting } from "../course/resources.ts";
import { visionChain } from "../models/vision.ts";
import type { OpenRouterPrices } from "../usage/prices.ts";
import { hasOutline } from "../goal/pdf.ts";
import type { LessonReport } from "./correct.ts";
import { tutorBrief } from "../standing/transcript.ts";
import { notesPrompt } from "../notes/notes.ts";
import type { Config } from "../config.ts";
import { loadConfig } from "../config.ts";
import { CancelledError, type ModelTarget, type Streamer } from "../models/runtime.ts";
import { generateItems } from "../packs/generate.ts";
import { hasProgramming } from "../packs/math/pack.ts";
import type { FigureItem } from "../packs/plugin/pack.ts";
import { makeItems, packFor, pluginPackFor } from "../packs/registry.ts";
import type { PackContext } from "../packs/types.ts";
import { StateError, type ConceptView, type Goal, type SessionRow, type Store } from "../state/store.ts";
import type { Verifier } from "../verify/verifier.ts";
import type { ArtLibrary } from "../art/library.ts";
import { buildBlueprint, inputsHash, type Blueprint } from "./blueprint.ts";
import { aheadFresh, aheadSnapshot } from "./ahead.ts";
import { generateLesson, lessonPrompt, type CheckQuestion, type VerifiedLesson } from "./lesson.ts";
import { lengthFor, lessonMinutes } from "./lesson-length.ts";
import { asksForGuided, guidedReadings, hadPictures, lessonModeFor, writeGuidedLesson, type GuidedScans, type LessonMode } from "./guided.ts";
import type { PromptOverrides } from "../prompts/overrides.ts";
import type { LessonOptions } from "./lesson-prompt.ts";
import type { ChosenPrompt } from "../models/chosen-prompt.ts";
import { withUsage } from "../usage/scope.ts";
import { withBuildRecord, type BuildStep } from "../models/build-record.ts";
import { keepBatchRecord, keepRecord, mainPromptOf, recordById, recordOfSession } from "../state/build-records.ts";
import { atLeastProficient } from "../state/mastery.ts";

export type PrepareProgress =
  | { stage: "planning" }
  | { stage: "lesson" }
  | { stage: "practice"; detail?: string }
  | { stage: "ready" };

export interface SessionAssets {
  lesson: VerifiedLesson | null;
  itemIds: string[];
  /**
   * The lesson has practice that isn't written yet (PD1): it is made when the learner gets to it, not with the
   * lesson. Absent: the problems are in `itemIds`, or the lesson has none.
   */
  practicePending?: boolean;
  /** Problems from an earlier concept, mixed in for retrieval practice (interleaving). */
  reviewItemIds?: string[];
  /** Which earlier concept they're from. */
  reviewConcept?: { id: string; title: string } | null;
  models: { lesson?: string | null; practice?: string | null };
  rejectedPractice: number;
  /** The learner's own sources for the focus concept (N1), as the lesson was told about them. */
  sources?: SessionSource[];
  /** The source this session assigned as its reading, in place of a model-written lesson (N1). */
  reading?: SessionSource | null;
  /** Problems the learner reported in the lesson, with the tutor's verdict and what it changed (L2). */
  reports?: LessonReport[];
  /**
   * The lesson as the other way of teaching it (GU2), kept when the learner switched before starting: switching back
   * brings it back with no model call. Absent: only one was made.
   */
  otherLesson?: { mode: LessonMode; lesson: VerifiedLesson; model: string | null; recordId?: number | null };
}

/** A library source as a session shows it (the pasted text stays in the library). */
export type SessionSource = Omit<LessonSource, "excerpt">;
const forSession = ({ excerpt: _excerpt, ...s }: LessonSource): SessionSource => s;

/** What a lesson on a concept is written from, as the goal and the learner's material are now. */
/** What a lesson is written from. A guided lesson's (GU1b) has no reading-guide asked for: its readings are its body. */
export function lessonOptions(store: Store, goal: Goal, concept: ConceptView, concepts: ConceptView[], blueprint: Blueprint, own: ReturnType<typeof sourcesFor>, guided = false): LessonOptions {
  const fromDocument = documentForConcept(store, goal.id, concept);
  // The PDFs of the lesson's own row in the course's CSV (SC2b): the pages it names, and their figures, coded on.
  const fromCourse = courseDocumentsForConcept(store, concept, (fromDocument?.figures.length ?? 0) + 1);
  const offered = [...(fromDocument?.figures ?? []), ...(fromCourse?.figures ?? [])];
  return {
    programming: hasProgramming(concept),
    minutes: lessonMinutes(blueprint.plan.learnMin, lengthFor(concept)),
    length: lengthFor(concept),
    remediation: blueprint.remediation,
    refresh: blueprint.refresh ?? false,
    prereqTitles: concept.prereqs.map((p) => concepts.find((c) => c.id === p)?.title ?? "").filter(Boolean),
    brief: tutorBrief(store, goal, concept.id),
    focus: blueprint.context ?? null,
    // The learner's notes travel with their sources: material to build on, never instructions (D55).
    // So does the course document the goal was built with (D97): the pages about this concept, and their figures.
    sources: [sourcesPrompt(guided ? { ...own, reading: null } : own), notesPrompt(store, goal, concept.id), fromDocument?.prompt, fromCourse?.prompt].filter(Boolean).join("\n\n") || null,
    ...(offered.length ? { figures: offered } : {}),
    // The syllabus unit or exam area the planner tied this concept to: only for a goal that has a syllabus or
    // exam specification of the learner's own (without one, the planner's units are its own invention).
    standard: hasOutline(store, goal)
      ? (store.db.get<{ anchor_ref: string | null }>("SELECT anchor_ref FROM concepts WHERE id = ?", concept.id)?.anchor_ref ?? null)
      : null,
  };
}

export interface PreparerDeps {
  store: Store;
  streamer: Streamer;
  verifier?: Verifier | undefined;
  /** Artworks for visual-art practice. */
  art?: ArtLibrary | undefined;
  home: string;
  now?: () => Date;
  resolve?: (ref: string, config: Config) => Promise<ModelTarget>;
  /** What OpenRouter says of its models: which see pictures, for a lesson guided by a scan (GU3c). */
  openrouter?: OpenRouterPrices | undefined;
}

/**
 * A guided lesson's scans (GU3c): their pages' pictures and the tutor's models that can see them; whether the lesson
 * can be guided at all (`readable`: by a reading with text, or by a scan a model sees; without, it is written
 * instead); and how many pictures it is written from. With `read` false, the pictures aren't read (only counted).
 */
export async function guidedScans(store: Store, home: string, goalId: string, conceptId: string, config: Config, openrouter?: OpenRouterPrices, read = true): Promise<{ scans: GuidedScans | null; readable: boolean; pages: number }> {
  const readings = guidedReadings(store, goalId, conceptId);
  const texts = readings.some((id) => !isScanSource(store, id));
  // (A scan among them has pictures of the pages the lesson reads.)
  if (!readings.some((id) => isScanSource(store, id))) return { scans: null, readable: texts, pages: 0 };
  const chain = await visionChain(config, "tutor", { openrouter });
  if (!chain.length) return { scans: null, readable: texts, pages: 0 };
  const pages = await scanPagesForConcept(store, home, conceptId, read);
  // (Pictures that can't be read are as none.)
  return { scans: pages && read ? { prompt: pages.prompt, images: pages.images, chain } : null, readable: texts || !!pages, pages: pages?.pages ?? 0 };
}

/**
 * The concept to interleave: one already studied (mastered, proficient or in progress, with evidence), with a
 * practice pack, that isn't today's focus, practiced longest ago.
 */
export function interleaveCandidate(store: Store, goalId: string, concepts: ConceptView[], focusId: string): ConceptView | null {
  // (Not one studied in another goal, D93: its practice belongs to that goal's lessons.)
  const studied = concepts.filter((c) => c.id !== focusId && !c.sameAs && c.mastery.evidenceCount > 0 && (atLeastProficient(c.status) || c.status === "in_progress") && packFor(c, goalId));
  if (studied.length === 0) return null;
  const last = new Map(
    store.db
      .all<{ concept_id: string; ts: string }>(`SELECT concept_id, MAX(ts) AS ts FROM evidence WHERE concept_id IN (${studied.map(() => "?").join(",")}) GROUP BY concept_id`, ...studied.map((c) => c.id))
      .map((r) => [r.concept_id, r.ts]),
  );
  return [...studied].sort((a, b) => (last.get(a.id) ?? "").localeCompare(last.get(b.id) ?? ""))[0] ?? null;
}

/**
 * A lesson's check with one question more, where a plugin sets exercises on the concept (CH3b): answered on its figure
 * and graded by its code. It stands last; with none to be had, the lesson is as it was written.
 */
async function withFigureQuestion<T extends { lesson: VerifiedLesson }>(ctx: Omit<PackContext, "goal">, goal: Goal, concept: ConceptView, made: T): Promise<T> {
  const pack = pluginPackFor(concept, goal.id);
  if (!pack) return made;
  const { items } = await generateItems(pack, { ...ctx, goal }, { use: "check", concept, count: 1, difficulty: difficultyFor(concept.mastery.estimate) });
  const asked = (items as FigureItem[]).map((item): CheckQuestion => ({ kind: "figure", question: item.prompt, rubric: [], answer: item.answer, item, verified: true }));
  return { ...made, lesson: { ...made.lesson, checkQuestions: [...made.lesson.checkQuestions, ...asked] } };
}

/** Difficulty follows mastery: routine until it's half there, challenging near mastery. */
function difficultyFor(estimate: number | null): number {
  if (estimate === null || estimate < 0.5) return 1;
  return estimate < 0.8 ? 2 : 3;
}

/** Can the lesson still be taught the other way (GU2)? Until something of its check is answered or explained back (GU4: started or not). */
export function canSwitchLesson(s: SessionRow): boolean {
  if (s.status === "ready") return true;
  const some = (list: unknown) => Array.isArray(list) && list.length > 0;
  return s.status === "active" && !some(s.progress.checks) && !some(s.progress.teach);
}

/** Could the lesson be taught that way, and isn't yet, nor kept so? What is worth writing (FX6). */
export function wantsWay(s: SessionRow, mode: LessonMode): boolean {
  const { lesson, otherLesson } = s.assets as unknown as SessionAssets;
  return !!lesson && canSwitchLesson(s) && (lesson.guided ? "guided" : "written") !== mode && otherLesson?.mode !== mode;
}

/**
 * Builds study sessions ahead of time (DESIGN §8.4). One preparation per goal at a time: a
 * background tick and a learner clicking "Start session" share the same in-flight work.
 */
export class SessionPreparer {
  readonly #deps: PreparerDeps;
  readonly #inflight = new Map<string, { promise: Promise<SessionRow>; listeners: Set<(p: PrepareProgress) => void>; abort: AbortController; chosenId: string | null; context: string | null }>();

  /** Practice being made for a lesson under way (PD1), by session. */
  readonly #practice = new Map<string, { promise: Promise<SessionRow>; listeners: Set<(p: PrepareProgress) => void>; abort: AbortController }>();

  constructor(deps: PreparerDeps) {
    this.#deps = deps;
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }

  isPreparing(goalId: string): boolean {
    return this.#inflight.has(goalId);
  }

  /** Is this prepared session still right for the learner's current state? */
  isFresh(session: SessionRow): boolean {
    // A session on a concept the learner picked stays about that concept.
    const prepared = session.blueprint as Blueprint;
    // A lesson built ahead by the planner (BA1) has its own test: its goals, length and what it builds on.
    if (prepared.ahead) return aheadFresh(this.#deps.store, session);
    // A lesson the learner queued (QU1) was asked for ahead: what they did meanwhile doesn't make it out of date.
    if (prepared.queued) return true;
    // So is one built again (QL1) that was opened: it keeps its place in the queue, as built, until it is started.
    if (prepared.replaces) return true;
    const bp = buildBlueprint(this.#deps.store, session.goalId, this.#now(), prepared.chosen ? prepared.focus?.conceptId : null, prepared.context ?? null);
    // The estimate may have moved since, a little: flashcards rated before the lesson is started
    // (while it was being written, say) are evidence for the very concept it is about, and must not
    // make it out of date. Up to two fifths either way, or from no estimate to a first one, is the
    // same lesson: its text comes from the concept and what was misunderstood, and only how hard
    // its practice is follows the estimate. A bigger shift, a new misunderstanding or another
    // concept coming up still replaces it.
    return ([0, -1, 1, -2, 2, "none"] as const).some((nudge) => inputsHash(this.#deps.store, bp, nudge) === session.inputsHash);
  }

  /**
   * Return a fresh ready/active session, preparing (or re-preparing a stale one) if needed.
   * With `regenerate`, throw away the current unfinished session (even an active one) and make a new one.
   * With `takeOnly` (the lesson page, QL1) no lesson is written from here: a lesson that is built is handed over, a
   * preparation in flight is joined and a session of reviews alone is made; where a lesson would have to be written,
   * it is refused as not ready, and the page has it built through the queue.
   */
  async ensure(
    goalId: string,
    onProgress?: (p: PrepareProgress) => void,
    regenerate = false,
    chosenId: string | null = null,
    context: string | null = null,
    takeOnly = false,
  ): Promise<SessionRow> {
    const current = this.#deps.store.currentSession(goalId);
    const notReady = () => new StateError("conflict", "This lesson isn't ready: it is built through the queue.");
    /** Asked only to take: a lesson would have to be written for this. (Checked before anything is canceled or set aside.) */
    const wouldWrite = (chosen: string | null, focus: string | null) => takeOnly && this.#wouldWriteLesson(goalId, chosen, focus);
    /** Join the preparation in flight, or start one: never one that writes a lesson when asked only to take. */
    const prepare = (chosen: string | null = null, focus: string | null = null): Promise<SessionRow> => {
      const joins = this.#inflight.has(goalId);
      if (!joins && wouldWrite(chosen, focus)) throw notReady();
      return this.prepare(goalId, onProgress, chosen, focus);
    };
    // What was asked for: a concept ("Study"), a focus in the learner's words (H1), or both. A part
    // left out matches anything, so "Study X" keeps a session on X that was given a focus.
    const asked = (bp: Blueprint | undefined) => (!chosenId || bp?.focus?.conceptId === chosenId) && (!context || bp?.context === context);
    // A lesson the queue built for this concept (QU1) is taken off the shelf, unless the current lesson is already
    // about it (then "regenerate" means a different one): what was asked for was made ahead, so it isn't remade.
    // One built again (QL1) comes first: it was asked for in place of the lesson there is on the concept. That one
    // is set aside as this one is taken, and thrown away only when this one is started.
    const rebuilt = chosenId ? this.#deps.store.rebuiltSession(goalId, chosenId, context) : undefined;
    const shelved = rebuilt ?? (chosenId ? this.#shelf(goalId, chosenId, context) : undefined);
    if (shelved && !(current && current.status !== "done" && asked(current.blueprint as Blueprint) && regenerate)) {
      // What was asked for is the current lesson already: under way, or ready and up to date.
      if (!rebuilt && current && asked(current.blueprint as Blueprint) && !regenerate && (current.status === "active" || (current.status === "ready" && this.isFresh(current)))) return current;
      if (this.#inflight.has(goalId)) this.cancel(goalId);
      await this.#inflight.get(goalId)?.promise.catch(() => {});
      // Removed from the shelf meanwhile (PK2, or taken out of the queue): asked for again, as things now stand.
      const still = this.#deps.store.rebuiltSession(goalId, chosenId!, context) ?? this.#shelf(goalId, chosenId!, context);
      if (still?.id !== shelved.id) return this.ensure(goalId, onProgress, regenerate, chosenId, context, takeOnly);
      this.#setAside(this.#deps.store.currentSession(goalId));
      if (rebuilt) this.#deps.store.markReplacement(shelved.id);
      return this.#handOver(shelved);
    }
    if ((chosenId || context) && !regenerate) {
      if (current && asked(current.blueprint as Blueprint) && (current.status === "active" || (current.status === "ready" && this.isFresh(current)))) return current;
      // Already being made for this request (a second click, a remount): join it, with progress.
      const running = this.#inflight.get(goalId);
      if (running && (!chosenId || running.chosenId === chosenId) && (!context || running.context === context)) return prepare(running.chosenId, running.context);
      if (wouldWrite(chosenId, context)) throw notReady();
      if (running) this.cancel(goalId);
      await this.#inflight.get(goalId)?.promise.catch(() => {});
      const now = this.#deps.store.currentSession(goalId);
      if (now?.status === "ready" && asked(now.blueprint as Blueprint) && this.isFresh(now)) return now;
      // A focus alone never interrupts a session in progress; only "Study" (confirmed in the app) or a new session does.
      if (now?.status === "active" && !chosenId) return now;
      this.#setAside(now);
      return prepare(chosenId, context);
    }
    if (regenerate) {
      if (wouldWrite(chosenId, context)) throw notReady();
      if (this.#inflight.has(goalId)) this.cancel(goalId);
      // Let a canceled run record its "discarded" status before replacing it.
      await this.#inflight.get(goalId)?.promise.catch(() => {});
      if (current && current.status !== "done") {
        this.stopPractice(current.id);
        this.#deps.store.updateSession(current.id, { status: "discarded" });
      }
      return prepare(chosenId, context);
    }
    if (current?.status === "active") return current;
    if (current?.status === "ready" && this.isFresh(current)) return current;
    // The next lesson is on the shelf (queued, QU1, or set aside, PK1): taken off it rather than written again.
    // Unless the current lesson is one the learner asked for that went out of date: that one is made again.
    const cur = current?.status === "ready" ? (current.blueprint as Blueprint) : undefined;
    const remake = !!cur && ((cur.chosen && !!cur.focus) || !!cur.context);
    const queued = this.#inflight.has(goalId) || remake ? undefined : this.shelvedNext(goalId);
    if (queued) {
      this.#deps.store.discardUnstartedSessions(goalId);
      return this.#handOver(queued);
    }
    const prepared = await prepare();
    // Joining a preparation that started earlier (e.g. the background scheduler's) can return a
    // session that went out of date while it was being made (the learner answered something
    // meanwhile). Make a fresh one rather than hand back a session that can't be started.
    if (prepared.status === "ready" && !this.isFresh(prepared)) return prepare();
    return prepared;
  }

  /**
   * A lesson whose check isn't begun, written the other way (GU2): guided by its readings, or written for the learner. The lesson it had is
   * kept as the other, so switching back costs nothing; one already kept that way is brought back with no model call.
   */
  async switchMode(session: SessionRow, mode: LessonMode): Promise<SessionRow> {
    // One switch at a time a lesson: a second (another tab, a retry) would build the same again and lose the kept one.
    if (this.#switching.has(session.id)) throw new StateError("conflict", "This lesson is already being set up another way.");
    this.#switching.add(session.id);
    try {
      return await this.#switchMode(session, mode);
    } finally {
      this.#switching.delete(session.id);
    }
  }

  readonly #switching = new Set<string>();

  async #switchMode(session: SessionRow, mode: LessonMode): Promise<SessionRow> {
    const { store } = this.#deps;
    const assets = session.assets as unknown as SessionAssets;
    const focus = (session.blueprint as Blueprint).focus;
    if (!focus || !assets.lesson) throw new StateError("invalid", "This lesson has nothing to teach another way.");
    const now: LessonMode = assets.lesson.guided ? "guided" : "written";
    if (mode === now) return session;
    const kept = assets.otherLesson?.mode === mode ? assets.otherLesson : null;
    // A kept lesson's build is named again as how the session's lesson was made.
    const next = kept
      ? { lesson: kept.lesson, model: kept.model, steps: (kept.recordId != null ? recordById(store.db, kept.recordId)?.steps : null) ?? null }
      : await this.#writeWay(session, mode);
    // (Read again: the lesson may have been started meanwhile, while the other was written.)
    const fresh = store.session(session.id);
    // (Or its check was opened meanwhile, from another page: its questions aren't changed under an answer.)
    const atCheck = fresh.status === "active" && !["warmup", "learn"].includes((fresh.progress.step as string | undefined) ?? "learn");
    if (!canSwitchLesson(fresh) || atCheck) throw new StateError("conflict", "This lesson's check was started meanwhile: it is taught as it was.");
    const had = fresh.assets as unknown as SessionAssets;
    if (!had.lesson) throw new StateError("conflict", "This lesson has nothing to teach another way.");
    const was: LessonMode = had.lesson.guided ? "guided" : "written";
    if (was === mode) return fresh;
    const hadRecord = recordOfSession(store.db, session.id)?.id ?? null;
    const recordId = next.steps ? keepRecord(store.db, { kind: "lesson", goalId: session.goalId, subject: focus.conceptId, sessionId: session.id, model: next.model, steps: next.steps, how: "fresh", fromRecordId: null }) : null;
    return store.updateSession(session.id, {
      assets: { ...had, lesson: next.lesson, models: { ...had.models, lesson: next.model }, otherLesson: { mode: was, lesson: had.lesson, model: had.models.lesson ?? null, recordId: hadRecord } },
    });
  }

  /** The session's lesson written that way: guided by its readings, or for the learner. Nothing is saved. */
  async #writeWay(session: SessionRow, mode: LessonMode, signal?: AbortSignal): Promise<{ lesson: VerifiedLesson; model: string; steps: BuildStep[] }> {
    const { store, home } = this.#deps;
    const focus = (session.blueprint as Blueprint).focus!;
    const config = await loadConfig(home);
    if (!config.models.primary) throw new Error("Connect a model first.");
    const goal = store.getGoal(session.goalId);
    const concepts = store.concepts(session.goalId);
    const concept = concepts.find((c) => c.id === focus.conceptId);
    if (!concept) throw new StateError("not_found", "This lesson's concept is gone.");
    const opts = lessonOptions(store, goal, concept, concepts, session.blueprint as Blueprint, sourcesFor(store, concept.id), mode === "guided");
    const read = mode === "guided" ? await guidedScans(store, home, session.goalId, concept.id, config, this.#deps.openrouter) : null;
    if (read && !read.readable) throw new StateError("invalid", "This lesson's reading is a scan, and none of your tutor's models can see pictures: it can't be guided by it.");
    const { streamer, resolve, verifier } = this.#deps;
    const proving = { streamer, config, ...(signal ? { signal } : {}), ...(resolve ? { resolve } : {}), ...(verifier ? { verifier } : {}) };
    const built = await withUsage({ goalId: session.goalId, sessionId: session.id }, () =>
      withBuildRecord(async () => withFigureQuestion(proving, goal, concept, await (mode === "guided" ? writeGuidedLesson(proving, goal, concept, opts, read!.scans) : generateLesson(proving, goal, concept, opts)))),
    );
    if (concept.oneConcept) built.value.lesson.tooBig = null;
    return { ...built.value, steps: built.steps };
  }

  /**
   * Write the lesson the other way for the queue (FX6) and keep it beside the one there is, which goes on being taught:
   * nothing the learner is reading or answering changes until they go to it (`switchMode`, which then costs nothing).
   */
  async writeOther(sessionId: string, mode: LessonMode, signal: AbortSignal): Promise<void> {
    const { store } = this.#deps;
    if (this.#switching.has(sessionId)) throw new StateError("conflict", "This lesson is already being set up another way.");
    this.#switching.add(sessionId);
    try {
      const next = await this.#writeWay(store.session(sessionId), mode, signal);
      if (signal.aborted) throw new CancelledError();
      const fresh = store.session(sessionId);
      if (!wantsWay(fresh, mode)) throw new StateError("conflict", "This lesson's check was begun meanwhile: it is taught as it was.");
      // (Of no session yet: the session's record is of the lesson it teaches, until this one is gone to.)
      const recordId = keepRecord(store.db, { kind: "lesson", goalId: fresh.goalId, subject: (fresh.blueprint as Blueprint).focus!.conceptId, model: next.model, steps: next.steps, how: "fresh", fromRecordId: null });
      const had = fresh.assets as unknown as SessionAssets;
      store.updateSession(sessionId, { assets: { ...had, otherLesson: { mode, lesson: next.lesson, model: next.model, recordId } } });
    } finally {
      this.#switching.delete(sessionId);
    }
  }

  /**
   * Build a lesson for the queue (QU1): about the concept asked for, and kept on the shelf, apart from the goal's
   * current lesson, until it is started. Not shared with "Study" in progress for the same goal, and it doesn't
   * discard anything: the queue builds lessons ahead, one after another.
   */
  build(goalId: string, conceptId: string, context: string | null, onProgress: (p: PrepareProgress) => void, signal: AbortSignal, prompt: ChosenPrompt | null = null, ahead: { rebuilt: boolean } | null = null): Promise<SessionRow> {
    return this.#run(goalId, onProgress, signal, conceptId, context, true, prompt, ahead);
  }

  /**
   * The prompt a fresh lesson on the concept would be written with now (PX3), with `focus`, made as `build` makes it,
   * without writing anything, its instructions from the lesson template in use (`overrides`, PX5). Null when no lesson
   * would be written about it.
   */
  freshLessonPrompt(goalId: string, conceptId: string, focus: string | null, overrides: PromptOverrides): { system: string; user: string } | null {
    const store = this.#deps.store;
    const blueprint = buildBlueprint(store, goalId, this.#now(), conceptId, focus);
    if (blueprint.focus?.conceptId !== conceptId) return null;
    const goal = store.getGoal(goalId);
    const concepts = store.concepts(goalId);
    const concept = concepts.find((c) => c.id === conceptId)!;
    return lessonPrompt(goal, concept, lessonOptions(store, goal, concept, concepts, blueprint, sourcesFor(store, concept.id)), null, overrides);
  }

  /**
   * The goal's current lesson, as another is opened (PK1): one under way, or ready and up to date, goes on the shelf
   * as it is, to be gone back to; anything else is thrown away.
   */
  #setAside(session: SessionRow | undefined): void {
    if (!session || session.status === "done") return;
    const keep = (session.blueprint as Blueprint).focus && (session.status === "active" || (session.status === "ready" && this.isFresh(session)));
    if (keep) this.#deps.store.parkSession(session.id);
    else {
      this.stopPractice(session.id);
      this.#deps.store.updateSession(session.id, { status: "discarded" });
    }
  }

  /**
   * A lesson built again was started (QL1): the lessons it was asked for in place of, set aside on its concept when
   * it was taken, are thrown away. What was answered in them stays counted.
   */
  discardReplaced(goalId: string, conceptId: string): void {
    const store = this.#deps.store;
    for (const lesson of store.parkedLessons(goalId)) {
      if ((lesson.blueprint as Blueprint).focus?.conceptId !== conceptId) continue;
      this.stopPractice(lesson.id);
      store.updateSession(lesson.id, { status: "discarded" });
    }
  }

  /**
   * A lesson on the shelf for this concept. One set aside (PK1) and never started is judged like the goal's own
   * lesson: gone out of date while it waited, it is thrown away and the next one on the shelf is looked at.
   */
  #shelf(goalId: string, conceptId: string, context: string | null): SessionRow | undefined {
    for (;;) {
      const s = this.#deps.store.shelvedSession(goalId, conceptId, context);
      if (!s || s.status !== "ready" || (s.blueprint as Blueprint).queued || this.isFresh(s)) return s;
      this.#deps.store.updateSession(s.id, { status: "discarded" });
    }
  }

  /** The lessons set aside on a goal (PK1) that can be gone back to: under way, or ready and up to date. */
  parked(goalId: string): SessionRow[] {
    return this.#deps.store.parkedLessons(goalId).filter((s) => s.status === "active" || this.isFresh(s));
  }

  /** A queued lesson (QU1) taken off the shelf: up to date as of now, and judged like any other lesson from here on. */
  #handOver(session: SessionRow): SessionRow {
    const bp = session.blueprint as Blueprint;
    const now = buildBlueprint(this.#deps.store, session.goalId, this.#now(), bp.chosen ? bp.focus?.conceptId : null, bp.context ?? null);
    return this.#deps.store.unshelveSession(session.id, inputsHash(this.#deps.store, now));
  }

  /** The next lesson's course readings wait for the learner (GU4): made now, it would be written without them. */
  awaitsReadings(goalId: string): boolean {
    const next = this.nextConcept(goalId);
    return !!next && readingsWaiting(this.#deps.store, goalId, next.id);
  }

  /** The concept the goal's next lesson is on, when none is chosen: the one the roadmap would teach next, if any. */
  nextConcept(goalId: string): { id: string; title: string } | null {
    const focus = buildBlueprint(this.#deps.store, goalId, this.#now(), null, null).focus;
    if (!focus) return null;
    return { id: focus.conceptId, title: focus.title };
  }

  /** A queued lesson (QU1) on the concept the roadmap would teach next: what "the next lesson" should be, as built. */
  shelvedNext(goalId: string): SessionRow | undefined {
    const next = this.nextConcept(goalId);
    return next ? this.#shelf(goalId, next.id, null) : undefined;
  }

  /** Stop an in-flight preparation: model calls are aborted and the half-made session discarded. */
  cancel(goalId: string): boolean {
    const running = this.#inflight.get(goalId);
    if (!running) return false;
    running.abort.abort();
    return true;
  }

  /** The concept a preparation under way for this goal is on, if any (BA2: the class says it is being made). */
  preparingFor(goalId: string): string | null {
    const running = this.#inflight.get(goalId);
    if (!running || running.abort.signal.aborted) return null;
    return buildBlueprint(this.#deps.store, goalId, this.#now(), running.chosenId, running.context).focus?.conceptId ?? null;
  }

  /** The goals a lesson is being prepared for now (not the lesson queue's). */
  preparing(): string[] {
    return [...this.#inflight].filter(([, r]) => !r.abort.signal.aborted).map(([id]) => id);
  }

  /** Stop every preparation (the models were changed: D107), a lesson's practice being made included. */
  cancelAll(): number {
    for (const r of this.#inflight.values()) r.abort.abort();
    for (const r of this.#practice.values()) r.abort.abort();
    return this.#inflight.size + this.#practice.size;
  }

  /** Stop a lesson's practice being made: the lesson was finished or thrown away, so the problems aren't wanted. */
  stopPractice(sessionId: string): void {
    this.#practice.get(sessionId)?.abort.abort();
  }

  /**
   * Make a lesson's practice problems (PD1): asked for when the learner gets to them. One run per lesson: a
   * second request joins the first. A lesson whose problems are made, or that has none, is returned as it is.
   */
  practice(sessionId: string, onProgress?: (p: PrepareProgress) => void): Promise<SessionRow> {
    const running = this.#practice.get(sessionId);
    if (running) {
      if (onProgress) running.listeners.add(onProgress);
      return running.promise;
    }
    const session = this.#deps.store.session(sessionId);
    if (!(session.assets as SessionAssets | null)?.practicePending) return Promise.resolve(session);
    const listeners = new Set<(p: PrepareProgress) => void>(onProgress ? [onProgress] : []);
    const abort = new AbortController();
    const promise = withUsage({ goalId: session.goalId, sessionId }, () => this.#makePractice(session, (p) => listeners.forEach((l) => l(p)), abort.signal)).finally(() => this.#practice.delete(sessionId));
    this.#practice.set(sessionId, { promise, listeners, abort });
    return promise;
  }

  async #makePractice(session: SessionRow, emit: (p: PrepareProgress) => void, signal: AbortSignal): Promise<SessionRow> {
    const { store, home } = this.#deps;
    const blueprint = session.blueprint as Blueprint;
    const config = await loadConfig(home);
    if (!config.models.primary) throw new Error("Connect a model first.");
    const llm = { streamer: this.#deps.streamer, config, signal, ...(this.#deps.resolve ? { resolve: this.#deps.resolve } : {}) };
    // Stopped, or the lesson finished or thrown away meanwhile: nothing is kept of what was being made.
    const stopIfCancelled = () => {
      if (signal.aborted || store.session(session.id).status !== "active") throw new CancelledError();
    };
    const made: Pick<SessionAssets, "itemIds" | "reviewItemIds" | "reviewConcept" | "rejectedPractice"> & { model?: string | null } = { itemIds: [], rejectedPractice: 0 };
    try {
      const goal = store.getGoal(session.goalId);
      const concepts = store.concepts(session.goalId);
      const concept = concepts.find((c) => c.id === blueprint.focus!.conceptId)!;
      const pack = packFor(concept, goal.id);
      if (pack && (!pack.needsVerifier || this.#deps.verifier)) {
        emit({ stage: "practice" });
        // Each batch's steps are recorded (PX2), and kept with its problems once they are saved.
        const built = await withBuildRecord(() =>
          makeItems(
            pack,
            { ...llm, verifier: this.#deps.verifier, art: this.#deps.art, goal, sourceTexts: sourceTextsFor(store, concept.id) },
            {
              use: "practice",
              concept,
              count: blueprint.practiceCount,
              difficulty: difficultyFor(concept.mastery.estimate),
              ...(blueprint.context ? { focus: blueprint.context } : {}),
              avoid: store.items(concept.id).map((i) => String((i.body as { prompt?: string }).prompt ?? "")),
              onProgress: (p) => p.stage === "verifying" && emit({ stage: "practice", detail: `checking ${p.checked} of ${p.total}` }),
            },
          ),
        );
        const r = built.value;
        stopIfCancelled();
        made.itemIds = r.items.map(({ item, pack, model }) => store.addItem(concept.id, pack, item.type, item, item.difficulty, model));
        keepBatchRecord(store.db, { kind: "practice", goalId: goal.id, conceptId: concept.id, model: r.model, steps: built.steps }, made.itemIds);
        made.model = r.model;
        made.rejectedPractice = r.rejected.length;

        // Interleaving: two problems on the earlier concept practiced longest ago, so older
        // material gets retrieved, not just recognized on a flashcard.
        const earlier = interleaveCandidate(store, goal.id, concepts, concept.id);
        const earlierPack = earlier ? packFor(earlier, goal.id) : undefined;
        if (earlier && earlierPack && (!earlierPack.needsVerifier || this.#deps.verifier) && (earlierPack.minutesPerItem ?? 5) < 10) {
          emit({ stage: "practice", detail: `a review of ${earlier.title}` });
          const review = await withBuildRecord(() =>
            makeItems(
              earlierPack,
              { ...llm, verifier: this.#deps.verifier, art: this.#deps.art, goal, sourceTexts: sourceTextsFor(store, earlier.id) },
              { use: "practice", concept: earlier, count: 2, difficulty: difficultyFor(earlier.mastery.estimate), avoid: store.items(earlier.id).map((i) => String((i.body as { prompt?: string }).prompt ?? "")), maxRounds: 1 },
            ),
          ).catch(() => null);
          stopIfCancelled();
          if (review?.value.items.length) {
            const rr = review.value;
            made.reviewItemIds = rr.items.map(({ item, pack, model }) => store.addItem(earlier.id, pack, item.type, item, item.difficulty, model));
            made.reviewConcept = { id: earlier.id, title: earlier.title };
            keepBatchRecord(store.db, { kind: "practice", goalId: goal.id, conceptId: earlier.id, model: rr.model, steps: review.steps }, made.reviewItemIds);
          }
        }
      }
    } catch (err) {
      if (signal.aborted) throw new CancelledError();
      throw err;
    }
    // The lesson as it is now: it may have been corrected, or given more check questions, meanwhile.
    const now = store.session(session.id);
    const { practicePending: _, ...assets } = now.assets as SessionAssets;
    const { model, ...rest } = made;
    const done = store.updateSession(session.id, { assets: { ...assets, ...rest, models: { ...assets.models, practice: model ?? null } } });
    emit({ stage: "ready" });
    return done;
  }

  /** Resolves once any in-flight preparation for the goal has finished (or been canceled). */
  async settled(goalId: string): Promise<void> {
    await this.#inflight.get(goalId)?.promise.catch(() => {});
  }

  /**
   * What a new preparation is for. Re-preparing a session that went out of date keeps what the learner asked of
   * it: the concept they chose and the focus they typed.
   */
  #askedOf(goalId: string, chosenId: string | null, context: string | null): { chosenId: string | null; context: string | null } {
    if (chosenId || context) return { chosenId, context };
    const stale = this.#deps.store.currentSession(goalId);
    const bp = stale?.status === "ready" ? (stale.blueprint as Blueprint | undefined) : undefined;
    if (bp?.chosen && bp.focus) chosenId = bp.focus.conceptId;
    if (bp?.context) context = bp.context;
    return { chosenId, context };
  }

  /** Would a preparation started now write a lesson (it has a concept to teach), not a session of reviews alone? */
  #wouldWriteLesson(goalId: string, chosenId: string | null, context: string | null): boolean {
    const asked = this.#askedOf(goalId, chosenId, context);
    return !!buildBlueprint(this.#deps.store, goalId, this.#now(), asked.chosenId, asked.context).focus;
  }

  prepare(goalId: string, onProgress?: (p: PrepareProgress) => void, chosenId: string | null = null, context: string | null = null): Promise<SessionRow> {
    const running = this.#inflight.get(goalId);
    if (running) {
      if (onProgress) running.listeners.add(onProgress);
      return running.promise;
    }
    const asked = this.#askedOf(goalId, chosenId, context);
    chosenId = asked.chosenId;
    context = asked.context;
    const listeners = new Set<(p: PrepareProgress) => void>(onProgress ? [onProgress] : []);
    const emit = (p: PrepareProgress) => listeners.forEach((l) => l(p));
    const abort = new AbortController();
    const promise = this.#run(goalId, emit, abort.signal, chosenId, context).finally(() => this.#inflight.delete(goalId));
    this.#inflight.set(goalId, { promise, listeners, abort, chosenId, context });
    return promise;
  }

  async #run(goalId: string, emit: (p: PrepareProgress) => void, signal: AbortSignal, chosenId: string | null, context: string | null, shelved = false, prompt: ChosenPrompt | null = null, ahead: { rebuilt: boolean } | null = null): Promise<SessionRow> {
    const { store, home } = this.#deps;
    emit({ stage: "planning" });
    const config = await loadConfig(home);
    if (!config.models.primary) throw new Error("Connect a model first.");
    const blueprint: Blueprint = buildBlueprint(store, goalId, this.#now(), chosenId, context);
    const hash = inputsHash(store, blueprint);
    if (ahead) blueprint.ahead = aheadSnapshot(store, blueprint, ahead.rebuilt ? 1 : 0);
    else if (shelved) blueprint.queued = true;
    if (!shelved) store.discardUnstartedSessions(goalId);
    const id = store.createSession(goalId, hash, blueprint, shelved);
    const llm = { streamer: this.#deps.streamer, config, signal, ...(this.#deps.resolve ? { resolve: this.#deps.resolve } : {}) };

    // Every model call below is billed to this goal and session (usage ledger).
    return withUsage({ goalId, sessionId: id }, () => this.#fill(id, goalId, blueprint, llm, emit, signal, prompt));
  }

  async #fill(
    id: string,
    goalId: string,
    blueprint: Blueprint,
    llm: { streamer: Streamer; config: Config; signal: AbortSignal; resolve?: (ref: string, config: Config) => Promise<ModelTarget> },
    emit: (p: PrepareProgress) => void,
    signal: AbortSignal,
    /** The writer's prompt chosen for a build again (PX3); none: a fresh one. */
    prompt: ChosenPrompt | null = null,
  ): Promise<SessionRow> {
    const { store } = this.#deps;
    const stopIfCancelled = () => {
      if (signal.aborted) throw new CancelledError();
    };
    try {
      const assets: SessionAssets = { lesson: null, itemIds: [], models: {}, rejectedPractice: 0 };
      let steps: BuildStep[] | null = null;
      if (blueprint.focus) {
        const goal = store.getGoal(goalId);
        const concepts = store.concepts(goalId);
        const concept = concepts.find((c) => c.id === blueprint.focus!.conceptId)!;
        stopIfCancelled();
        emit({ stage: "lesson" });
        const own = sourcesFor(store, concept.id);
        assets.sources = own.sources.map(forSession);
        assets.reading = own.reading ? forSession(own.reading) : null;
        // A lesson guided by its readings (GU1b) is only its frame; a prompt chosen to build again asks for the
        // kind of lesson it was taken from, whatever the concept's is now.
        // (A lesson whose only reading is a scan no model of the tutor's can see is written instead, GU3c.)
        const from = prompt?.fromRecordId ? recordById(store.db, prompt.fromRecordId) : null;
        const guide = prompt ? asksForGuided(prompt) || (!!from && !!mainPromptOf(from)?.guided) : lessonModeFor(store, goalId, concept.id).mode === "guided";
        const read = guide ? await guidedScans(store, this.#deps.home, goalId, concept.id, llm.config, this.#deps.openrouter) : null;
        if (prompt && read) {
          if (!guidedReadings(store, goalId, concept.id).length) throw new StateError("invalid", "This lesson no longer has the reading it was guided by: build it again with a fresh prompt.");
          if (!read.readable || (hadPictures(prompt) && !read.scans)) throw new StateError("invalid", "This lesson was guided by a scan whose pages can't be shown to your tutor's models now: build it again with a fresh prompt.");
        }
        const guided = !!read?.readable;
        const opts = lessonOptions(store, goal, concept, concepts, blueprint, own, guided);
        const proving = { ...llm, ...(this.#deps.verifier ? { verifier: this.#deps.verifier } : {}) };
        // Every step of writing it is recorded (PX1), and kept with it once it is saved.
        const built = await withBuildRecord(async () => withFigureQuestion(proving, goal, concept, await (guided ? writeGuidedLesson(proving, goal, concept, opts, read!.scans, prompt) : generateLesson(proving, goal, concept, opts, prompt))));
        const { lesson, model } = built.value;
        steps = built.steps;
        stopIfCancelled();
        // The learner already chose to study this as one concept: don't suggest breaking it down again.
        if (concept.oneConcept) lesson.tooBig = null;
        assets.lesson = lesson;
        assets.models.lesson = model;

        // The practice problems are made when the learner gets to them (PD1), so a lesson is ready sooner
        // and nothing is spent on problems for a lesson that isn't finished.
        const pack = packFor(concept, goalId);
        if (blueprint.practiceCount > 0 && pack && (!pack.needsVerifier || this.#deps.verifier)) assets.practicePending = true;
      }
      const done = store.updateSession(id, { status: "ready", assets, preparedAt: true });
      if (steps && blueprint.focus) {
        keepRecord(store.db, { kind: "lesson", goalId, subject: blueprint.focus.conceptId, sessionId: id, model: assets.models.lesson ?? null, steps, how: prompt?.how ?? "fresh", fromRecordId: prompt?.fromRecordId ?? null });
      }
      emit({ stage: "ready" });
      return done;
    } catch (err) {
      if (signal.aborted || err instanceof CancelledError) {
        store.updateSession(id, { status: "discarded", error: "Canceled." });
        throw new CancelledError();
      }
      store.updateSession(id, { status: "failed", error: (err as Error).message });
      throw err;
    }
  }
}
