import type { Db } from "../state/db.ts";
import { gradeOf } from "../state/store/rows.ts";
import type { AdultLevel, SchoolGrade } from "../state/store-types.ts";
import { ladderStart } from "./ladders.ts";

/**
 * Which rungs of a shared syllabus are still needed (D132). Subfields and their syllabi are shared by
 * every learner, but where a ladder starts is each learner's own: the rungs below high school are
 * written, and concepts matched to them, only for the learners who start there.
 */

/** A concept sorted into a subfield, with where its learner's ladder starts. */
export interface SortedConcept {
  id: string;
  goalId: string;
  learnerId: string;
  subfieldId: string;
  start: number;
  /** The lowest rung it has been matched from; null when it hasn't been matched at all. */
  matchedFrom: number | null;
}

export function sortedConcepts(db: Db): SortedConcept[] {
  return db
    .all<{ id: string; goal_id: string; learner_id: string; subfield_id: string; ladder: string; grade: SchoolGrade | null; level: AdultLevel | null; matched_from: number | null }>(
      `SELECT c.id, c.goal_id, g.learner_id, c.subfield_id, s.ladder, l.grade, l.level,
              CASE WHEN c.syllabus_mapped_at IS NULL THEN NULL ELSE COALESCE(c.syllabus_mapped_from, 0) END AS matched_from
       FROM concepts c JOIN subfields s ON s.id = c.subfield_id JOIN goals g ON g.id = c.goal_id JOIN learners l ON l.id = g.learner_id
       ORDER BY s.created_at, s.id, c.goal_id, c.position`,
    )
    .map((r) => ({ id: r.id, goalId: r.goal_id, learnerId: r.learner_id, subfieldId: r.subfield_id, start: ladderStart(r.ladder, gradeOf(r)), matchedFrom: r.matched_from }));
}

/** The lowest rung written in each subfield that has a syllabus. */
export function lowestWritten(db: Db): Map<string, number> {
  return new Map(db.all<{ subfield_id: string; rung: number }>("SELECT subfield_id, MIN(rung) AS rung FROM rungs GROUP BY subfield_id").map((r) => [r.subfield_id, r.rung]));
}

/** Subfields whose syllabus doesn't reach down to where these concepts' learners start, with the rung to write from. */
export function toWrite(concepts: readonly SortedConcept[], written: ReadonlyMap<string, number>): Map<string, number> {
  const from = new Map<string, number>();
  for (const c of concepts) {
    if (c.start >= (written.get(c.subfieldId) ?? Infinity)) continue;
    from.set(c.subfieldId, Math.min(c.start, from.get(c.subfieldId) ?? Infinity));
  }
  return from;
}

/** Matched before, but not to the rungs its learner's ladder now starts with. */
export const needsRematch = (c: SortedConcept): boolean => c.matchedFrom !== null && c.start < c.matchedFrom;

export function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}
