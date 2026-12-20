import { assetsOf, checksOf } from "../api/session-context.ts";
import type { ConceptHistory, NextStep } from "../state/insight.ts";
import type { Level } from "../state/mastery.ts";
import type { Goal, MilestoneView, SessionRow, Store } from "../state/store.ts";

/**
 * A milestone's report card (GI6): what passing it showed, read from what is recorded (no model is called), as it
 * stood at the moment of the pass. It is built once, the first time it is asked for after the pass, and kept: later
 * work doesn't change it, and a pass undone by a roadmap change keeps its card (`current` false on it).
 */

/** An objective of a lesson on the concept, and whether a check showed it (an average of 80% on its own questions, GI3). */
export interface ObjectiveSeen {
  text: string;
  shown: boolean;
}

export interface ConceptReport {
  id: string;
  title: string;
  level: Level | null;
  /** The score (estimate) at the pass; null with no evidence then. */
  score: number | null;
  /** What was left to the next level then (GI2), with its dates; null when mastered or nothing was recorded. */
  next: NextStep | null;
  /** Placed out of by the starting-point check, with no work on it since. */
  placed: boolean;
  /** Each objective of its lessons, shown if any lesson's check showed it. */
  objectives: ObjectiveSeen[];
  /** Mix-ups found on it by the pass (GI4): fixed by then, or still open. */
  mixUpsFixed: string[];
  mixUpsOpen: string[];
  /** Slips in the steps noted in its lessons (GI4). */
  slips: number;
  lessons: number;
  practice: number;
  /** Time in its lessons, from each one's start to its end: an estimate (time elsewhere isn't recorded). */
  minutes: number;
  /** Its score over time and the moments its level changed, up to the pass (GI5). */
  history: ConceptHistory;
}

export interface CheckpointReport {
  score: number;
  /** The concepts it asked about (at most six), with each one's score. */
  concepts: { title: string; score: number }[];
  /** The questions answered wrong or left, with their concept. */
  missed: { concept: string; question: string }[];
}

export interface ReportCard {
  milestoneTitle: string;
  goalStatement: string;
  /** The learner it is about, by name; null for one who gave none. */
  learnerName: string | null;
  passedAt: string;
  /** How it was passed: its checkpoint, or every concept already proficient or placed out of. */
  passedBy: "checkpoint" | "placement";
  checkpoint: CheckpointReport | null;
  concepts: ConceptReport[];
}

/** A card with whether it is the milestone's current pass. */
export interface StoredReportCard {
  milestoneId: string;
  /** The milestone is still passed by the pass the card is about; false once a roadmap change undid it. */
  current: boolean;
  card: ReportCard;
}

/** A lesson left open far longer than one sits: counted at most this long, so a day left open isn't a day's study. */
const LESSON_MINUTES_MAX = 120;
/** An objective is shown when its own check questions average this much or more (GI3). */
const SHOWN_AT = 0.8;
/** The longest question kept on a card. */
const QUESTION_CHARS = 240;

const before = (ts: string | null, at: number): boolean => !!ts && new Date(ts).getTime() <= at;

/** The finished lessons on a concept up to the pass. */
function lessonsOn(store: Store, conceptId: string, at: number): SessionRow[] {
  const rows = store.db.all<{ id: string }>(
    "SELECT id FROM sessions WHERE status = 'done' AND json_extract(blueprint, '$.focus.conceptId') = ? ORDER BY started_at",
    store.studiedAs(conceptId),
  );
  return rows.map((r) => store.session(r.id)).filter((s) => before(s.endedAt, at));
}

/** A lesson's objectives, each shown or not by its own check questions (not the extra ones asked for while checking). */
function objectivesOf(session: SessionRow): ObjectiveSeen[] {
  const lesson = assetsOf(session).lesson;
  if (!lesson?.objectives?.length) return [];
  const answers = checksOf(session);
  return lesson.objectives.map((text, i) => {
    const id = `O${i + 1}`;
    const scores = answers.filter((c) => {
      const q = lesson.checkQuestions[c.index];
      return q?.objective === id && !q.extra;
    }).map((c) => c.score);
    const average = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    return { text, shown: scores.length > 0 && average >= SHOWN_AT };
  });
}

/** Objectives across all the lessons, each once: shown if any lesson showed it. */
function objectivesAcross(lessons: readonly SessionRow[]): ObjectiveSeen[] {
  const seen = new Map<string, boolean>();
  for (const objective of lessons.flatMap(objectivesOf)) seen.set(objective.text, (seen.get(objective.text) ?? false) || objective.shown);
  return [...seen].map(([text, shown]) => ({ text, shown }));
}

function slipsIn(lessons: readonly SessionRow[]): number {
  return lessons.reduce((n, s) => n + ((s.summary as { slips?: unknown[] } | null)?.slips?.length ?? 0), 0);
}

function minutesIn(lessons: readonly SessionRow[]): number {
  let minutes = 0;
  for (const s of lessons) {
    if (!s.startedAt || !s.endedAt) continue;
    const spent = (new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60_000;
    minutes += Math.min(Math.max(spent, 0), LESSON_MINUTES_MAX);
  }
  return Math.round(minutes);
}

/** Practice answered on the concept by the pass: answers to its practice problems (not ones only revealed, not a check's or an exam's). */
function practiceAnswered(store: Store, conceptId: string, at: string): number {
  return store.db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM evidence WHERE concept_id = ? AND artifact_ref LIKE 'item:%' AND kind IN ('problem', 'code', 'explain', 'writing') AND ts <= ?",
    store.studiedAs(conceptId),
    at,
  )!.n;
}

/** The mix-ups noted on the concept by the pass: those fixed by then, and those still open then. */
function mixUpsBy(store: Store, conceptId: string, at: string): { fixed: string[]; open: string[] } {
  const rows = store.db.all<{ description: string; resolved_at: string | null }>(
    "SELECT description, resolved_at FROM misconceptions WHERE concept_id = ? AND created_at <= ? ORDER BY created_at, id",
    store.studiedAs(conceptId),
    at,
  );
  const fixed = rows.filter((r) => r.resolved_at !== null && r.resolved_at <= at).map((r) => r.description);
  const open = rows.filter((r) => r.resolved_at === null || r.resolved_at > at).map((r) => r.description);
  return { fixed, open };
}

function conceptReport(store: Store, concept: { id: string; title: string }, passedAt: string): ConceptReport {
  const at = new Date(passedAt).getTime();
  const standing = store.standingAt(concept.id, passedAt);
  const lessons = lessonsOn(store, concept.id, at);
  const practice = practiceAnswered(store, concept.id, passedAt);
  const mixUps = mixUpsBy(store, concept.id, passedAt);
  return {
    id: concept.id,
    title: concept.title,
    level: standing.level,
    score: standing.estimate,
    next: standing.next,
    placed: standing.placed,
    objectives: objectivesAcross(lessons),
    mixUpsFixed: mixUps.fixed,
    mixUpsOpen: mixUps.open,
    slips: slipsIn(lessons),
    lessons: lessons.length,
    practice,
    minutes: minutesIn(lessons),
    history: store.conceptHistory(concept.id, passedAt),
  };
}

/**
 * The checkpoint that passed the milestone, with what it asked and what was missed; null when it was passed without
 * one. A checkpoint passes its milestone the moment it is finished (`Assessments.finish` writes both at once): one
 * finished earlier was an earlier pass, undone since.
 */
function checkpointReport(store: Store, milestoneId: string, passedAt: string): CheckpointReport | null {
  const row = store.db.get<{ id: string; score: number | null; result: string | null }>(
    `SELECT id, score, result FROM assessments WHERE kind = 'checkpoint' AND milestone_id = ? AND status = 'done' AND finished_at = ?
     ORDER BY finished_at DESC LIMIT 1`,
    milestoneId,
    passedAt,
  );
  const result = row?.result ? (JSON.parse(row.result) as { passed?: boolean; concepts?: { title: string; score: number }[] }) : null;
  if (!row || !result?.passed) return null;
  const items = store.db.all<{ item_id: string }>("SELECT id AS item_id FROM items WHERE assessment_id = ? ORDER BY created_at, rowid", row.id);
  const missed: CheckpointReport["missed"] = [];
  for (const { item_id } of items) {
    const answer = store.db.get<{ score: number }>("SELECT score FROM attempts WHERE item_id = ? AND kind = 'answer' ORDER BY ts LIMIT 1", item_id);
    if (answer && answer.score >= SHOWN_AT) continue;
    const item = store.item(item_id);
    const concept = store.db.get<{ title: string }>("SELECT title FROM concepts WHERE id = ?", item.conceptId)?.title ?? "";
    const prompt = String((item.body as { prompt?: unknown }).prompt ?? "");
    missed.push({ concept, question: prompt.length > QUESTION_CHARS ? `${prompt.slice(0, QUESTION_CHARS)}…` : prompt });
  }
  return { score: row.score ?? 0, concepts: (result.concepts ?? []).map((c) => ({ title: c.title, score: c.score })), missed };
}

/** Build a milestone's card as it stood when it was passed. */
export function buildReportCard(store: Store, goal: Goal, milestone: MilestoneView, passedAt: string): ReportCard {
  const required = store.concepts(goal.id).filter((c) => milestone.conceptIds.includes(c.id) && !c.optional);
  const checkpoint = checkpointReport(store, milestone.id, passedAt);
  return {
    milestoneTitle: milestone.title,
    goalStatement: goal.statement,
    learnerName: store.learnerOf(goal.id).name,
    passedAt,
    passedBy: checkpoint ? "checkpoint" : "placement",
    checkpoint,
    concepts: required.map((c) => conceptReport(store, c, passedAt)),
  };
}

/**
 * The goal's report cards, each milestone's newest first. A milestone passed with no card for its pass gets one now,
 * kept from then on (a milestone passed before cards existed, too).
 */
export function reportCards(store: Store, goal: Goal): StoredReportCard[] {
  const milestones = store.milestones(goal.id);
  for (const m of milestones) {
    if (!m.passedAt) continue;
    const kept = store.db.get("SELECT 1 FROM milestone_reports WHERE milestone_id = ? AND passed_at = ?", m.id, m.passedAt);
    if (kept) continue;
    const card = buildReportCard(store, goal, m, m.passedAt);
    store.db.run("INSERT INTO milestone_reports (milestone_id, passed_at, card, created_at) VALUES (?, ?, ?, ?)", m.id, m.passedAt, JSON.stringify(card), new Date().toISOString());
  }
  const passedAt = new Map(milestones.map((m) => [m.id, m.passedAt]));
  const rows = store.db.all<{ milestone_id: string; passed_at: string; card: string }>(
    `SELECT r.milestone_id, r.passed_at, r.card FROM milestone_reports r JOIN milestones m ON m.id = r.milestone_id
     WHERE m.goal_id = ? ORDER BY m.position, r.passed_at DESC`,
    goal.id,
  );
  return rows.map((r) => ({ milestoneId: r.milestone_id, current: passedAt.get(r.milestone_id) === r.passed_at, card: withHistories(store, r.milestone_id, r.passed_at, JSON.parse(r.card) as ReportCard) }));
}

/**
 * Build a milestone's current card again (recalibrate): from the work recorded by its pass, as when it was passed, but
 * under the grading as it is now, so a card kept under older rules reads as they now are. Its concepts, names and
 * checkpoint stay as kept; only each concept's grading is worked out again. (A concept since studied in another goal
 * is read where it is studied now.) Only the current pass's card:
 * an earlier one is about a milestone a roadmap change has changed since. Null when the milestone isn't passed by
 * `passedAt` (any more).
 */
export function recalibrateReportCard(store: Store, goal: Goal, milestoneId: string, passedAt: string): StoredReportCard | null {
  const milestone = store.milestones(goal.id).find((m) => m.id === milestoneId);
  if (!milestone?.passedAt || milestone.passedAt !== passedAt) return null;
  const row = store.db.get<{ card: string }>("SELECT card FROM milestone_reports WHERE milestone_id = ? AND passed_at = ?", milestoneId, passedAt);
  if (!row) {
    const card = buildReportCard(store, goal, milestone, passedAt);
    store.db.run("INSERT INTO milestone_reports (milestone_id, passed_at, card, created_at) VALUES (?, ?, ?, ?)", milestoneId, passedAt, JSON.stringify(card), new Date().toISOString());
    return { milestoneId, current: true, card };
  }
  // The card keeps what it was about: its concepts and names, and the checkpoint's result, as at the pass (a concept
  // moved, made optional or renamed since doesn't change it). Only each concept's grading is worked out again.
  const kept = JSON.parse(row.card) as ReportCard;
  const card: ReportCard = { ...kept, concepts: kept.concepts.map((c) => conceptReport(store, { id: c.id, title: c.title }, passedAt)) };
  store.db.run("UPDATE milestone_reports SET card = ? WHERE milestone_id = ? AND passed_at = ?", JSON.stringify(card), milestoneId, passedAt);
  return { milestoneId, current: true, card };
}

/**
 * A card kept before cards had each concept's history gets it now, up to its pass, and is kept with it. Only work
 * recorded by the pass is read, so it is the history the card would have had.
 */
function withHistories(store: Store, milestoneId: string, passedAt: string, card: ReportCard): ReportCard {
  if (card.concepts.every((c) => c.history)) return card;
  const filled: ReportCard = { ...card, concepts: card.concepts.map((c) => ({ ...c, history: c.history ?? store.conceptHistory(c.id, passedAt) })) };
  store.db.run("UPDATE milestone_reports SET card = ? WHERE milestone_id = ? AND passed_at = ?", JSON.stringify(filled), milestoneId, passedAt);
  return filled;
}
