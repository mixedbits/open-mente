import { createHash } from "node:crypto";
import { listCourseResources } from "../course/resources.ts";
import type { Store } from "../state/store.ts";
import type { AheadSnapshot, Blueprint } from "./blueprint.ts";

/** A concept's lesson length as it is written: the learner's choice, else what its study hours give. */
export const conceptLength = (c: { lessonLength: string | null; autoLength: string }): string => c.lessonLength ?? c.autoLength;

/** The concepts a lesson builds on, directly or through other concepts of the same goal. */
export function prerequisitesOf(store: Store, goalId: string, conceptId: string): string[] {
  const byId = new Map(store.concepts(goalId).map((c) => [c.id, c]));
  const out = new Set<string>();
  const queue = [...(byId.get(conceptId)?.prereqs ?? [])];
  while (queue.length) {
    const id = queue.pop()!;
    if (id === conceptId || out.has(id)) continue;
    out.add(id);
    for (const p of byId.get(id)?.prereqs ?? []) queue.push(p);
  }
  return [...out];
}

/** A signature of the results recorded on the concepts a lesson builds on, including a score changed in place. */
export function prereqEvidenceSignature(store: Store, ids: readonly string[]): string {
  if (!ids.length) return "empty";
  const rows = store.db.all(
    `SELECT id, kind, score, grader, note, artifact_ref AS artifactRef, ts, weight FROM evidence
      WHERE concept_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`,
    ...ids,
  );
  if (!rows.length) return "empty";
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
}

/** What a planner-built lesson was made from (BA1): its goals, length and results on what it builds on. */
export function aheadSnapshot(store: Store, bp: Blueprint, rebuilt = 0): AheadSnapshot {
  const concept = bp.focus ? store.concepts(bp.goalId).find((c) => c.id === bp.focus!.conceptId) : undefined;
  if (!concept) {
    return { title: bp.focus?.title ?? "", criteria: bp.focus?.masteryCriteria ?? "", length: "standard", estHours: "", prereqEvidence: "0:0", rebuilt };
  }
  return {
    title: concept.title,
    criteria: concept.masteryCriteria,
    length: conceptLength(concept),
    estHours: String(concept.estHours ?? ""),
    prereqEvidence: prereqEvidenceSignature(store, prerequisitesOf(store, bp.goalId, concept.id)),
    rebuilt,
  };
}

/**
 * Is a lesson built ahead still right for the learner (BA1)? Its concept, goals (mastery criteria), length and hours
 * must be as they were, and no results may have been recorded on what it builds on since it was made. (Today's
 * `isFresh` compares with the roadmap's next concept and counts neither, so built-ahead lessons need this.)
 */
export function aheadFresh(store: Store, session: { goalId: string; blueprint: unknown }): boolean {
  const bp = session.blueprint as Blueprint;
  const snap = bp.ahead;
  if (!snap) return true;
  const conceptId = bp.focus?.conceptId;
  if (!conceptId) return false;
  const concept = store.concepts(session.goalId).find((c) => c.id === conceptId);
  if (!concept) return false;
  return (
    concept.title === snap.title &&
    concept.masteryCriteria === snap.criteria &&
    conceptLength(concept) === snap.length &&
    String(concept.estHours ?? "") === snap.estHours &&
    prereqEvidenceSignature(store, prerequisitesOf(store, session.goalId, conceptId)) === snap.prereqEvidence
  );
}

export interface ClassReadings {
  /** Whether the lesson's course readings still wait for the learner (GU4): made now, it would be written without them. */
  waiting: boolean;
  /** The sites its waiting links are from. */
  sites: string[];
  /** How many readings still wait. */
  count: number;
}

/** A class's readings not downloaded yet, and the sites they come from (BA1/BA2). */
export function readingsOf(store: Store, goalId: string, conceptId: string): ClassReadings {
  const rows = listCourseResources(store, goalId).filter((r) => r.conceptId === conceptId);
  if (!rows.length) return { waiting: false, sites: [], count: 0 };
  const needing = rows.filter((r) => (r.pictures?.length ?? 0) > 0 || (r.status === "waiting" && (r.kind === "link" || r.chosen)));
  const waiting = !rows.some((r) => r.status === "kept") || needing.length > 0;
  return {
    waiting,
    sites: [...new Set(needing.map((r) => r.site).filter((s): s is string => !!s))].sort(),
    count: needing.length,
  };
}

/** Why a class can't be made ahead by code, or null when it can (BA1). */
export function cannotMakeAhead(store: Store, goal: { id: string; mode: string }, conceptId: string): { reason: string } | null {
  const concept = store.concepts(goal.id).find((c) => c.id === conceptId);
  if (!concept) return { reason: "This lesson is no longer in its course." };
  if (concept.sameAs) return { reason: "Studied in another goal." };
  if (concept.subgoal && !concept.subgoal.planned) return { reason: "This big topic needs its own roadmap first." };
  if (concept.big) return { reason: "This big topic needs its own roadmap first." };
  if (goal.mode === "strict" && concept.status === "locked") {
    return { reason: concept.gatedBy ? `Pass the “${concept.gatedBy}” checkpoint first.` : "Locked until what it builds on is done." };
  }
  return null;
}
