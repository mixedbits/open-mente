import { atLeastProficient, computeMastery, conceptStatus, type Grader } from "../state/mastery.ts";
import type { Store } from "../state/store.ts";
import { FIELDS, ladder, ladderStart, startsBelowHighSchool } from "./ladders.ts";

export interface EntryView {
  id: number;
  text: string;
  /** The learner's concepts that cover this entry, from any goal. */
  concepts: { id: string; title: string; goalSlug: string; mastered: boolean; coverage: "full" | "part"; /** Broken down into its own roadmap (H2): proven there, never examined itself. */ expanded?: boolean }[];
  /** Computed by code: a mastered concept covers all of it, or 2+ concepts cover parts and all are mastered. */
  mastered: boolean;
}

export function entryMastered(concepts: EntryView["concepts"]): boolean {
  if (concepts.some((c) => c.coverage === "full" && c.mastered)) return true;
  const parts = concepts.filter((c) => c.coverage === "part");
  return parts.length >= 2 && parts.every((c) => c.mastered);
}

/** A rung's syllabus is met when at least this share of its entries is mastered (DESIGN §13a). */
export const RUNG_MET = 0.8;

export interface RungView {
  rung: number;
  name: string;
  capability: string;
  entries: EntryView[];
  masteredCount: number;
  /** ≥ 80% of this rung's entries mastered. */
  met: boolean;
}

/**
 * Standing in a subfield (K2), computed by code. Rungs are 0-based; -1 = not on the ladder yet.
 * - provisional: highest rung whose syllabus is met, with every rung below it met too, down to where the
 *   learner's ladder starts (today's mastery);
 * - held: the highest rung ever reached; kept when mastery decays (then `rusty`), never silently lowered;
 * - examined: confirmed by a standing exam (K3), null until then.
 */
export interface StandingOf {
  provisional: number;
  held: number;
  examined: number | null;
  rusty: boolean;
  /** The rung above the one held, and how many entries (at or below it) are still to master. */
  next: { rung: number; name: string; entriesLeft: number } | null;
  /** In kindergarten to grade 8 (D132): the highest rung met above the one held, with one in between not met yet. Not held. */
  ahead: string | null;
  /** The rung the learner's ladder starts at, when its syllabus isn't written yet. */
  unwritten: string | null;
}

export interface SubfieldView {
  id: string;
  name: string;
  field: string;
  ladder: { id: string; name: string };
  conceptCount: number;
  /** The rung this learner's ladder starts at (D132). The rungs below it never count. */
  start: number;
  /** From `start` up (a rung below it only if the learner has work on it or holds it). null until the syllabus is written. */
  rungs: RungView[] | null;
  standing: StandingOf | null;
}

export interface FieldView {
  field: string;
  subfields: SubfieldView[];
}

/** Mastered entries still needed for a rung to be met. */
export function entriesToMeet(r: { entries: readonly unknown[]; masteredCount: number }): number {
  return Math.max(0, Math.ceil(RUNG_MET * r.entries.length - 1e-9) - r.masteredCount);
}

/** A rung by its position on the ladder: a learner's list needn't start at the ladder's first rung. */
export const rungAt = <R extends { rung: number }>(rungs: readonly R[] | null, rung: number): R | undefined => rungs?.find((r) => r.rung === rung);

/** Highest rung r with rungs start..r all met; -1 when the first isn't. */
export function provisionalRung(rungs: readonly { rung: number; met: boolean }[], start: number): number {
  let r = start;
  while (rungAt(rungs, r)?.met) r++;
  return r > start ? r - 1 : -1;
}

/**
 * Fields → subfields → rung syllabi with the learner's concepts on each entry (K1), and each
 * subfield's standing (K2). Mastery is recomputed from evidence as of `now`, so it reflects decay.
 * Records a newly reached rung (its only write).
 */
/**
 * Whether a concept is proven by graded evidence as of `now`: proficient (or mastered) by its estimate
 * and confidence alone (standing's rule, D126: placement and a passed lesson check don't count). A concept broken down into a sub-goal (H2) is proven when every required concept of that
 * roadmap is, at any depth: the evidence lives there.
 */
export function evidenceMastery(store: Store, now: Date): (conceptId: string) => boolean {
  const db = store.db;
  const evidence = new Map<string, { score: number; grader: Grader; ts: string; weight: number; kind: string }[]>();
  // With its kind: a revealed answer weighs less (D164).
  for (const e of db.all<{ concept_id: string; score: number; grader: Grader; ts: string; weight: number; kind: string }>("SELECT concept_id, score, grader, ts, weight, kind FROM evidence")) {
    const list = evidence.get(e.concept_id) ?? [];
    list.push(e);
    evidence.set(e.concept_id, list);
  }
  const studiedAs = new Map(db.all<{ id: string; same_as: string }>("SELECT id, same_as FROM concepts WHERE same_as IS NOT NULL").map((r) => [r.id, r.same_as]));
  const kids = new Map<string, { id: string; optional: number }[]>();
  for (const r of db.all<{ id: string; optional: number; parent: string }>(
    "SELECT c.id, c.optional, g.parent_concept_id AS parent FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE g.parent_concept_id IS NOT NULL",
  )) {
    kids.set(r.parent, [...(kids.get(r.parent) ?? []), r]);
  }
  // A sub-goal with no roadmap yet proves nothing; the concept's own evidence (from before) still can.
  const memo = new Map<string, boolean>();
  const mastered = (id: string, depth = 0): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const required = (kids.get(id) ?? []).filter((k) => !k.optional);
    // A concept studied in another goal (D93) is proven by that goal's concept: the evidence is there.
    const own = atLeastProficient(conceptStatus(computeMastery(evidence.get(studiedAs.get(id) ?? id) ?? [], now), true, false));
    const value = required.length > 0 && depth < 6 ? required.every((k) => mastered(k.id, depth + 1)) : own;
    memo.set(id, value);
    return value;
  };
  return (id) => mastered(id);
}

/**
 * For each concept inside a sub-goal: the topics above it (the concepts its goal, and the goals above,
 * expand). A topic and what's under it are the same work, so they never count twice (H4).
 */
export function topicsAbove(store: Store): (conceptId: string) => string[] {
  const parentOf = new Map(
    store.db
      .all<{ id: string; parent: string }>("SELECT c.id, g.parent_concept_id AS parent FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE g.parent_concept_id IS NOT NULL")
      .map((r) => [r.id, r.parent]),
  );
  return (id) => {
    const out: string[] = [];
    for (let p = parentOf.get(id); p && out.length < 6; p = parentOf.get(p)) out.push(p);
    return out;
  };
}

/**
 * One learner's standing (D99): the ladders are shared, what is counted on them is that learner's
 * concepts and evidence, and the rung held is theirs. `learnerId` left out: the learner being shown.
 */
export function standingView(store: Store, now: Date = new Date(), learnerId: string | undefined = store.currentLearner()?.id): FieldView[] {
  if (!learnerId) return [];
  const db = store.db;
  const subfields = db.all<{ id: string; field: string; name: string; ladder: string; n: number }>(
    `SELECT s.id, s.field, s.name, s.ladder, COUNT(c.id) AS n FROM subfields s
     JOIN concepts c ON c.subfield_id = s.id JOIN goals g ON g.id = c.goal_id WHERE g.learner_id = ? GROUP BY s.id ORDER BY s.field, s.name`,
    learnerId,
  );
  const grade = store.listLearners().find((l) => l.id === learnerId)?.grade;
  const concepts = db.all<{ id: string; title: string; slug: string; placed_at: string | null }>(
    "SELECT c.id, c.title, g.slug, c.placed_at FROM concepts c JOIN goals g ON g.id = c.goal_id WHERE c.subfield_id IS NOT NULL AND g.learner_id = ?",
    learnerId,
  );
  const proven = evidenceMastery(store, now);
  const above = topicsAbove(store);
  const expanded = new Set(db.all<{ id: string }>("SELECT parent_concept_id AS id FROM goals WHERE parent_concept_id IS NOT NULL UNION SELECT id FROM concepts WHERE covered_by IS NOT NULL").map((r) => r.id));
  const conceptById = new Map(
    concepts.map((c) => [
      c.id,
      {
        id: c.id,
        title: c.title,
        goalSlug: c.slug,
        // By graded evidence only, as of now. Being placed out (by a starting-point check, or past
        // material other goals proved) lets a goal skip a concept; it isn't proof for standing, so it
        // can't hold a rung up after the real evidence fades or its goal is deleted.
        // A topic with its own roadmap is proven there (H4).
        mastered: proven(c.id),
        ...(expanded.has(c.id) ? { expanded: true } : {}),
      },
    ]),
  );

  const out = new Map<string, FieldView>();
  for (const s of subfields) {
    const l = ladder(s.ladder);
    const start = ladderStart(l.id, grade);
    const rungRows = db.all<{ rung: number; capability: string }>("SELECT rung, capability FROM rungs WHERE subfield_id = ? ORDER BY rung", s.id);
    let rungs: RungView[] | null = null;
    let standing: StandingOf | null = null;
    if (rungRows.length) {
      const entries = db.all<{ id: number; rung: number; text: string }>("SELECT id, rung, text FROM syllabus_entries WHERE subfield_id = ? ORDER BY rung, position", s.id);
      const matches = db.all<{ entry_id: number; concept_id: string; coverage: "full" | "part" }>(
        `SELECT m.entry_id, m.concept_id, m.coverage FROM syllabus_matches m JOIN syllabus_entries e ON e.id = m.entry_id
         JOIN concepts c ON c.id = m.concept_id JOIN goals g ON g.id = c.goal_id WHERE e.subfield_id = ? AND g.learner_id = ?`,
        s.id,
        learnerId,
      );
      const row = db.get<StandingRow>("SELECT held_rung, examined_rung, earned_from FROM standing WHERE learner_id = ? AND subfield_id = ?", learnerId, s.id);
      const earned = Math.max(row?.held_rung ?? -1, row?.examined_rung ?? -1);
      const onLadder = (r: RungView) => r.rung >= start || r.rung === earned || r.entries.some((e) => e.concepts.length > 0);
      rungs = rungRows.map((r) => {
        const rungEntries = entries
          .filter((e) => e.rung === r.rung)
          .map((e) => {
            const all = matches.filter((m) => m.entry_id === e.id).flatMap((m) => {
              const c = conceptById.get(m.concept_id);
              return c ? [{ ...c, coverage: m.coverage }] : [];
            });
            // A topic and a concept of its own roadmap are one piece of work: when both cover the entry,
            // only the concept counts, so two "parts" from the same work can't prove it.
            const covered = new Set(all.flatMap((c) => above(c.id)));
            const covering = all.filter((c) => !covered.has(c.id));
            return { id: e.id, text: e.text, concepts: covering, mastered: entryMastered(covering) };
          });
        const masteredCount = rungEntries.filter((e) => e.mastered).length;
        return {
          rung: r.rung,
          name: l.rungs[r.rung]?.name ?? `Rung ${r.rung + 1}`,
          capability: r.capability,
          entries: rungEntries,
          masteredCount,
          met: rungEntries.length > 0 && masteredCount / rungEntries.length >= RUNG_MET,
        };
      }).filter(onLadder);
      standing = standingOf(store, learnerId, { id: s.id, ladderId: l.id, start }, rungs, row, now);
    }
    const f = out.get(s.field) ?? { field: s.field, subfields: [] };
    f.subfields.push({ id: s.id, name: s.name, field: s.field, ladder: { id: l.id, name: l.name }, conceptCount: s.n, start, rungs, standing });
    out.set(s.field, f);
  }
  const order = (f: string) => (FIELDS as readonly string[]).indexOf(f);
  return [...out.values()].sort((a, b) => order(a.field) - order(b.field));
}

/** `earned_from`: where the learner's ladder started when the rung was reached (a grade may have changed since). */
type StandingRow = { held_rung: number; examined_rung: number | null; earned_from: number };

function standingOf(store: Store, learnerId: string, sub: { id: string; ladderId: string; start: number }, rungs: RungView[], row: StandingRow | undefined, now: Date): StandingOf {
  const { start } = sub;
  const provisional = provisionalRung(rungs, start);
  // Earned when the ladder started higher (a grade set late, or wrong before): it counts once the rungs now below it are
  // met. Until then it is left as it is stored, so it is back if the ladder starts there again.
  const setAside = !!row && !allMet(rungs, start, row.earned_from);
  let held = setAside ? provisional : (row?.held_rung ?? -1);
  let examined = setAside ? null : (row?.examined_rung ?? null);
  let earnedFrom = setAside ? start : (row?.earned_from ?? start);
  if (!setAside && (provisional > held || earnedFrom > start)) {
    held = Math.max(held, provisional);
    earnedFrom = start;
    examined = passedExam(store, learnerId, sub.id, held) ?? examined;
    store.db.run(
      `INSERT INTO standing (learner_id, subfield_id, held_rung, reached_at, examined_rung, earned_from) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (learner_id, subfield_id) DO UPDATE SET
         held_rung = excluded.held_rung, reached_at = excluded.reached_at, examined_rung = excluded.examined_rung, earned_from = excluded.earned_from`,
      learnerId,
      sub.id,
      held,
      now.toISOString(),
      examined,
      earnedFrom,
    );
  }
  const top = Math.max(held, examined ?? -1);
  // What must still be met to hold it: the rungs it was earned by, less those a higher grade has left behind.
  const heldFrom = Math.min(top, Math.max(start, earnedFrom));
  const startRung = rungAt(rungs, start);
  return {
    provisional,
    held,
    examined,
    rusty: top >= 0 && provisionalRung(rungs, heldFrom) < top,
    next: startRung ? nextRung(rungs, start, top) : null,
    ahead: startsBelowHighSchool(sub.ladderId, start) ? aheadRung(rungs, Math.max(start, top)) : null,
    unwritten: startRung ? null : ladder(sub.ladderId).rungs[start]!.name,
  };
}

/** Whether every rung from one up to another (not itself) is met. */
function allMet(rungs: RungView[], from: number, until: number): boolean {
  for (let r = from; r < until; r++) if (!rungAt(rungs, r)?.met) return false;
  return true;
}

/** The highest rung up to the one held whose exam was passed. It may have been passed before the rung was held (D132). */
function passedExam(store: Store, learnerId: string, subfieldId: string, held: number): number | null {
  const row = store.db.get<{ rung: number | null }>(
    "SELECT MAX(rung) AS rung FROM standing_exams WHERE learner_id = ? AND subfield_id = ? AND status = 'done' AND json_extract(result, '$.passed') = 1 AND rung <= ?",
    learnerId,
    subfieldId,
    held,
  );
  return row?.rung ?? null;
}

function nextRung(rungs: RungView[], start: number, top: number): StandingOf["next"] {
  const next = rungAt(rungs, Math.max(top + 1, start));
  if (!next) return null;
  // Entries still needed to meet every rung up to the next one (a rung is met at 80%, not 100%).
  const entriesLeft = unmetUpTo(rungs, start, next.rung).reduce((n, r) => n + entriesToMeet(r), 0);
  return { rung: next.rung, name: next.name, entriesLeft };
}

/** The rungs still to meet on the way to one, from where the learner's ladder starts. */
export function unmetUpTo(rungs: readonly RungView[], start: number, rung: number): RungView[] {
  return rungs.filter((r) => r.rung >= start && r.rung <= rung && !r.met);
}

/** The highest rung met above the given one, by name. */
function aheadRung(rungs: RungView[], above: number): string | null {
  return rungs.findLast((r) => r.met && r.rung > above)?.name ?? null;
}
