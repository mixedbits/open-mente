import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { conceptLevel, conceptStatus, computeMastery, LATER_RECALL_ANSWERS, LATER_RECALL_DAYS, type Grader, type LevelEvidence } from "./mastery.ts";
import { Store, type GoalInput } from "./store.ts";

// Noon UTC: an hour either way stays on the same calendar day in any time zone from UTC-11 to UTC+11.
const DAY0 = new Date("2026-12-01T12:00:00Z").getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ts = (at: number) => new Date(at).toISOString();

/** A lesson's check answers, model-graded, a minute apart from `at`. */
const check = (session: string, scores: number[], at = DAY0): LevelEvidence[] =>
  scores.map((score, i) => ({ score, grader: "llm", kind: "explain", artifactRef: `check:${session}:${i}`, ts: ts(at + i * 60_000) }));
/** One graded (or self-rated) answer. */
const answer = (score: number, at: number, kind = "problem", grader: Grader = "deterministic", artifactRef: string | null = null): LevelEvidence => ({ score, grader, kind, artifactRef, ts: ts(at) });
/** A practice set's answer. */
const practice = (score: number, at: number): LevelEvidence => answer(score, at, "problem", "deterministic", `item:p${at}`);

const sizes = (entries: [string, number][]) => ({ checkSizes: new Map(entries) });

describe("levels (D126)", () => {
  it("is proficient once a lesson's check is finished at 80% or more, on only a few model-graded answers", () => {
    const passed = check("s1", [0.9, 0.8, 0.85]);
    // Three model-graded answers aren't enough evidence by themselves (confidence about 0.45).
    expect(computeMastery(passed, new Date(DAY0 + HOUR)).confidence).toBeLessThan(0.6);
    expect(conceptLevel(passed, sizes([["s1", 3]])).level).toBe("proficient");
    // Not finished (a fourth question unanswered), or finished under 80%: not yet.
    expect(conceptLevel(passed, sizes([["s1", 4]])).level).toBeNull();
    expect(conceptLevel(check("s1", [0.9, 0.6, 0.8]), sizes([["s1", 3]])).level).toBeNull();
  });

  it("is mastered after practice since then and graded work on a later day", () => {
    const history = [...check("s1", [0.9, 0.9]), practice(1, DAY0 + HOUR), answer(0.9, DAY0 + LATER_RECALL_DAYS * DAY, "assessment"), answer(1, DAY0 + LATER_RECALL_DAYS * DAY + 60_000)];
    const lvl = conceptLevel(history, sizes([["s1", 2]]));
    expect(lvl.level).toBe("mastered");
    expect(lvl.proficientAt).toBe(ts(DAY0 + 60_000));
    expect(lvl.masteredAt).toBe(ts(DAY0 + LATER_RECALL_DAYS * DAY + 60_000));
    // Without the practice, or with only one later answer, it stays proficient.
    expect(conceptLevel(history.filter((e) => !e.artifactRef?.startsWith("item:")), sizes([["s1", 2]])).level).toBe("proficient");
    expect(LATER_RECALL_ANSWERS).toBe(2);
    expect(conceptLevel(history.slice(0, -1), sizes([["s1", 2]])).level).toBe("proficient");
  });

  it("isn't mastered by work on the same day it became proficient, or the next", () => {
    const base = [...check("s1", [0.9, 0.9]), practice(1, DAY0 + HOUR)];
    const sameDay = [...base, answer(1, DAY0 + HOUR + 60_000), answer(1, DAY0 + HOUR + 120_000)];
    expect(conceptLevel(sameDay, sizes([["s1", 2]])).level).toBe("proficient");
    const nextDay = [...base, answer(1, DAY0 + DAY), answer(1, DAY0 + DAY + 60_000)];
    expect(conceptLevel(nextDay, sizes([["s1", 2]])).level).toBe("proficient");
  });

  it("isn't mastered by flashcard self-ratings alone", () => {
    const later = DAY0 + 5 * DAY;
    const history = [...check("s1", [0.9, 0.9]), practice(1, DAY0 + HOUR), answer(1, later, "review", "self"), answer(1, later + 60_000, "review", "self"), answer(1, later + 120_000, "review", "self")];
    expect(conceptLevel(history, sizes([["s1", 2]])).level).toBe("proficient");
  });

  it("counts a placement by the starting-point check as proficient, until confident evidence says otherwise; later work can master it", () => {
    expect(conceptLevel([], { placedAt: ts(DAY0) }).level).toBe("proficient");
    expect(conceptStatus({ estimate: null, confidence: 0, evidenceCount: 0 }, true, true)).toBe("proficient");
    const mastered = [practice(1, DAY0 + HOUR), answer(1, DAY0 + 3 * DAY), answer(1, DAY0 + 3 * DAY + 60_000)];
    expect(conceptLevel(mastered, { placedAt: ts(DAY0) }).level).toBe("mastered");
    // Confident evidence under the mark overrides the placement.
    const wrong = [0, 1, 2, 3, 4].map((i) => answer(0.3, DAY0 + HOUR + i * 60_000));
    expect(conceptLevel(wrong, { placedAt: ts(DAY0) }).level).toBeNull();
  });

  it("doesn't count the practice that made it proficient as the practice mastery needs", () => {
    const answers = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => practice(1, DAY0 + i * 60_000));
    const reached = conceptLevel(answers);
    expect(reached.level).toBe("proficient");
    // Only the practice up to the answer that made it proficient.
    const practised = answers.filter((e) => e.ts <= reached.proficientAt!);
    const recalled = [...practised, answer(1, DAY0 + 3 * DAY), answer(1, DAY0 + 3 * DAY + 60_000)];
    expect(conceptLevel(recalled).level).toBe("proficient");
    // Practice after reaching proficient, then later recall, masters it.
    const more = [...practised, practice(1, DAY0 + HOUR), answer(1, DAY0 + 3 * DAY), answer(1, DAY0 + 3 * DAY + 60_000)];
    expect(conceptLevel(more).level).toBe("mastered");
  });

  it("drops one level once slips bring the cumulative score under 60%, and keeps it through a single slip", () => {
    const later = DAY0 + 2 * DAY;
    // 9.2 of weight, all right.
    const mastered = [...check("s1", [1, 1]), ...[1, 2, 3, 4, 5, 6].map((i) => practice(1, DAY0 + i * HOUR)), answer(1, later), answer(1, later + 60_000)];
    expect(conceptLevel(mastered, sizes([["s1", 2]])).level).toBe("mastered");
    const slips = (n: number) => [...mastered, ...Array.from({ length: n }, (_, i) => answer(0, later + (i + 2) * 60_000))];
    // Six checked problems wrong: 61%, still mastered.
    expect(conceptLevel(slips(6), sizes([["s1", 2]])).level).toBe("mastered");
    // A seventh: under 60% with two in a row short: proficient (one level down), not lower.
    expect(computeMastery(slips(7), new Date(later + HOUR)).estimate).toBeLessThan(0.6);
    expect(conceptLevel(slips(7), sizes([["s1", 2]])).level).toBe("proficient");
    // One more is forgiven at the new level; a second takes it too.
    expect(conceptLevel(slips(8), sizes([["s1", 2]])).level).toBe("proficient");
    expect(conceptLevel(slips(9), sizes([["s1", 2]])).level).toBeNull();
  });

  it("isn't mastered while the score is under 80%, however good the later answers (D164)", () => {
    const later = DAY0 + 3 * DAY;
    // Proficient by its check; practice with a miss (69%); then two good answers days later (74%).
    const evidence = [...check("s1", [1, 1]), practice(0, DAY0 + HOUR), practice(1, DAY0 + 2 * HOUR), answer(0.9, later, "assessment", "llm"), answer(0.85, later + 1, "assessment", "llm")];
    expect(computeMastery(evidence, new Date(later + HOUR)).estimate).toBeLessThan(0.8);
    expect(conceptLevel(evidence, sizes([["s1", 2]])).level).toBe("proficient");
    // With the misses made good, the same later answers master it.
    const madeGood = [...evidence.slice(0, 4), ...[4, 5, 6, 7, 8].map((i) => practice(1, DAY0 + i * HOUR)), ...evidence.slice(4)];
    expect(computeMastery(madeGood, new Date(later + HOUR)).estimate).toBeGreaterThanOrEqual(0.8);
    expect(conceptLevel(madeGood, sizes([["s1", 2]])).level).toBe("mastered");
  });
});

const GOAL: GoalInput = {
  kind: "competence",
  statement: "Become competent at linear algebra",
  why: "coursework",
  weeklyHours: 6,
  selfEstimate: "some",
  targetLevel: "proficient",
  mode: "strict",
  language: "en",
};

describe("levels in the store (D126)", () => {
  let dir: string;
  let clock: Date;
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "om-levels-"));
    clock = new Date(DAY0);
    store = new Store(join(dir, "state", "openmente.sqlite"), () => clock);
  });
  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const tick = (ms = 60_000) => (clock = new Date(clock.getTime() + ms));

  it("finishing a lesson's check at 80% makes the concept proficient, and unlocks what needs it", () => {
    const g = store.createGoal(GOAL);
    const vec = store.addConcept(g.id, { title: "Vectors", pack: "math", masteryCriteria: "x" });
    const mat = store.addConcept(g.id, { title: "Matrices", pack: "math", masteryCriteria: "x" });
    store.addPrereq(vec, mat);
    const status = () => Object.fromEntries(store.concepts(g.id).map((c) => [c.title, c.status]));
    // A lesson with three questions of its own (and one extra asked for while checking, which isn't the lesson's check).
    const s = store.createSession(g.id, "h", { focus: { conceptId: vec, title: "Vectors" } });
    const q = (extra: boolean) => ({ question: "q", kind: "explain", ...(extra ? { extra: true } : {}) });
    store.updateSession(s, { assets: { lesson: { checkQuestions: [q(false), q(false), q(false), q(true)] }, itemIds: [] } });
    for (const i of [0, 1]) {
      tick();
      store.recordEvidence(vec, { kind: "explain", score: 0.9, grader: "llm", artifactRef: `check:${s}:${i}` });
    }
    expect(status()).toEqual({ Vectors: "in_progress", Matrices: "locked" });
    tick();
    store.recordEvidence(vec, { kind: "explain", score: 0.85, grader: "llm", artifactRef: `check:${s}:2` });
    expect(status()).toEqual({ Vectors: "proficient", Matrices: "ready" });
    // Practice, then two days later graded work that holds up: mastered, read again from the evidence after a restart.
    tick();
    store.recordEvidence(vec, { kind: "problem", score: 1, grader: "deterministic", artifactRef: "item:p1" });
    for (const score of [1, 0.9]) {
      tick(LATER_RECALL_DAYS * DAY);
      store.recordEvidence(vec, { kind: "assessment", score, grader: "deterministic", artifactRef: `item:a${score}` });
    }
    expect(status()).toEqual({ Vectors: "mastered", Matrices: "ready" });
    store.db.run("UPDATE mastery SET proficient_at = NULL, mastered_at = NULL");
    store.recomputeAllMastery();
    expect(status().Vectors).toBe("mastered");
  });
});
