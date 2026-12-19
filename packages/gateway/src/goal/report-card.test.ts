import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { reportCards } from "./report-card.ts";

// A milestone's report card (GI6): read from what is recorded, as it stood at the pass, and kept.

let home: string;
let store: Store;
let clock = new Date("2026-12-07T17:00:00Z");
const tick = (minutes: number) => (clock = new Date(clock.getTime() + minutes * 60_000));

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-gi6-"));
  clock = new Date("2026-12-07T17:00:00Z");
  store = new Store(statePath(home), () => clock);
  store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [] });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const LESSON = {
  title: "Limits",
  objectives: ["You will be able to compute a limit.", "You will be able to explain why it exists."],
  checkQuestions: [
    { kind: "problem", question: "Compute it.", rubric: ["2"], objective: "O1" },
    { kind: "explain", question: "Why?", rubric: ["because"], objective: "O2" },
    { kind: "explain", question: "Another?", rubric: ["x"], extra: true },
  ],
};

/** A goal with one milestone of two concepts (and an optional one, which a card leaves out). */
function goalWithMilestone() {
  const goal = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
  const [limits, continuity, extra] = ["Limits", "Continuity", "Epsilon-delta"].map((title) => store.addConcept(goal.id, { title, pack: "math", masteryCriteria: title }));
  store.db.run("UPDATE concepts SET optional = 1 WHERE id = ?", extra!);
  store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position) VALUES ('m1', ?, 'Foundations', 'Show it', 0)", goal.id);
  for (const c of [limits, continuity, extra]) store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m1', ?)", c!);
  return { goal, limits: limits!, continuity: continuity! };
}

/** A finished 30-minute lesson on the concept: its check showed the first objective, not the second; one slip noted. */
function finishedLesson(goalId: string, conceptId: string) {
  const id = store.createSession(goalId, "h", { focus: { conceptId, title: "Limits" } });
  const checks = [
    { index: 0, score: 0.9 },
    { index: 1, score: 0.4 },
    { index: 2, score: 1 },
  ].map((c) => ({ ...c, answer: "a", feedback: "f", misconception: null }));
  store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: LESSON, itemIds: [], models: {}, rejectedPractice: 0 }, progress: { checks } });
  tick(30);
  store.updateSession(id, { status: "done", endedAt: true, summary: { slips: ["dropped a sign"] } });
  tick(1);
}

const good = (conceptId: string, n: number, kind = "problem") => {
  for (let i = 0; i < n; i++) {
    store.recordEvidence(conceptId, { kind, score: 1, grader: "deterministic", artifactRef: `item:${conceptId}:${i}:${clock.getTime()}` });
    tick(1);
  }
};
const pass = () => store.db.run("UPDATE milestones SET passed_at = ? WHERE id = 'm1'", clock.toISOString());
const cards = (goalId: string) => reportCards(store, store.getGoal(goalId));

describe("a milestone's report card (GI6)", () => {
  it("says what passing it showed: each concept's level and score, objectives, mix-ups, slips and effort", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    finishedLesson(goal.id, limits);
    store.addMisconception(limits, "the limit is the value at the point");
    good(limits, 6);
    good(continuity, 6);
    tick(5);
    pass();
    const [only] = cards(goal.id);
    expect(only).toMatchObject({ milestoneId: "m1", current: true });
    const card = only!.card;
    expect(card).toMatchObject({ milestoneTitle: "Foundations", goalStatement: "Calculus", learnerName: "Maya", passedBy: "placement", checkpoint: null });
    // The optional concept isn't on it.
    expect(card.concepts.map((c) => c.title)).toEqual(["Limits", "Continuity"]);
    const [onLimits] = card.concepts;
    expect(onLimits).toMatchObject({ level: "proficient", lessons: 1, minutes: 30, slips: 1, practice: 6 });
    expect(onLimits!.score).toBeGreaterThan(0.8);
    expect(onLimits!.objectives).toEqual([
      { text: "You will be able to compute a limit.", shown: true },
      { text: "You will be able to explain why it exists.", shown: false },
    ]);
    // Six good answers after it was noted cleared the mix-up (resolved after three at 80%).
    expect(onLimits!.mixUpsFixed).toEqual(["the limit is the value at the point"]);
    expect(onLimits!.mixUpsOpen).toEqual([]);
    // What was left to Mastered then, with its dates (GI2).
    expect(onLimits!.next).toMatchObject({ to: "mastered" });
  });

  it("is kept as it was: later work doesn't change it", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    pass();
    const first = cards(goal.id)[0]!.card;
    tick(60 * 24 * 3);
    good(limits, 4);
    store.addMisconception(continuity, "continuity means no holes anywhere");
    expect(cards(goal.id)[0]!.card).toEqual(first);
  });

  it("is built as things stood at the pass, even when first asked for later", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    pass();
    tick(60);
    // Work after the pass, before the card is first built.
    for (let i = 0; i < 4; i++) {
      store.recordEvidence(limits, { kind: "problem", score: 0, grader: "deterministic" });
      tick(1);
    }
    expect(cards(goal.id)[0]!.card.concepts[0]).toMatchObject({ level: "proficient", practice: 6 });
  });

  it("has each concept's history up to the pass: its score over time and when it became proficient", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    pass();
    tick(60);
    // Work after the pass isn't on it.
    good(limits, 3);
    const onLimits = cards(goal.id)[0]!.card.concepts[0]!;
    expect(onLimits.history.points).toHaveLength(6);
    expect(onLimits.history.points.every((p) => p.ts <= store.milestones(goal.id)[0]!.passedAt!)).toBe(true);
    expect(onLimits.history.changes.map((c) => c.to)).toEqual(["proficient"]);
  });

  it("a card kept before cards had histories gets them, up to its pass, and keeps them", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    pass();
    const built = cards(goal.id)[0]!.card;
    const old = { ...built, concepts: built.concepts.map(({ history: _, ...c }) => c) };
    store.db.run("UPDATE milestone_reports SET card = ? WHERE milestone_id = 'm1'", JSON.stringify(old));
    tick(60);
    good(limits, 3);
    expect(cards(goal.id)[0]!.card).toEqual(built);
    const kept = store.db.get<{ card: string }>("SELECT card FROM milestone_reports WHERE milestone_id = 'm1'")!;
    expect(JSON.parse(kept.card)).toEqual(built);
  });

  it("a pass undone keeps its card, marked as not the current one; the next pass makes a new one", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    pass();
    cards(goal.id);
    store.db.run("UPDATE milestones SET passed_at = NULL WHERE id = 'm1'");
    expect(cards(goal.id).map((c) => c.current)).toEqual([false]);
    tick(60);
    pass();
    expect(cards(goal.id).map((c) => c.current)).toEqual([true, false]);
  });

  it("names a checkpoint passed, with what it asked and what was missed", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    const asked = (conceptId: string, prompt: string, score: number) => {
      const id = store.addItem(conceptId, "math", "numeric", { type: "numeric", prompt, answer: "2", check: "2", solution: "s", hints: [], difficulty: 2 }, 2, null);
      store.db.run("UPDATE items SET assessment_id = 'a1' WHERE id = ?", id);
      store.db.run("INSERT INTO attempts (item_id, kind, response, score, correct, ts) VALUES (?, 'answer', 'x', ?, ?, ?)", id, score, score >= 0.8 ? 1 : 0, clock.toISOString());
    };
    store.db.run(
      "INSERT INTO assessments (id, goal_id, kind, milestone_id, status, concept_ids, result, score, created_at, finished_at) VALUES ('a1', ?, 'checkpoint', 'm1', 'done', '[]', ?, 0.85, ?, ?)",
      goal.id,
      JSON.stringify({ passed: true, placed: [], concepts: [{ conceptId: limits, title: "Limits", score: 1 }, { conceptId: continuity, title: "Continuity", score: 0.7 }] }),
      clock.toISOString(),
      clock.toISOString(),
    );
    asked(limits, "Find the limit of x^2 at 1.", 1);
    asked(continuity, "Is 1/x continuous at 0?", 0);
    // (A checkpoint passes its milestone the moment it is finished.)
    pass();
    expect(cards(goal.id)[0]!.card).toMatchObject({
      passedBy: "checkpoint",
      checkpoint: { score: 0.85, concepts: [{ title: "Limits", score: 1 }, { title: "Continuity", score: 0.7 }], missed: [{ concept: "Continuity", question: "Is 1/x continuous at 0?" }] },
    });
  });

  it("a milestone not passed has no card", () => {
    const { goal, limits } = goalWithMilestone();
    good(limits, 6);
    expect(cards(goal.id)).toEqual([]);
  });

  it("says a concept placed out by the starting-point check is placed out, its answers there included (review of GI6a)", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    // The starting-point check: its answers recorded with the placement, at the same moment.
    for (const c of [limits, continuity]) {
      store.recordEvidence(c, { kind: "assessment", score: 1, grader: "deterministic", artifactRef: `item:dx-${c}` });
      store.db.run("UPDATE concepts SET placed_at = ? WHERE id = ?", clock.toISOString(), c);
      store.recomputeMastery(c);
    }
    pass();
    tick(1);
    // Work after the pass, before the card is first built, doesn't change it.
    good(continuity, 6);
    const card = cards(goal.id)[0]!.card;
    expect(card.concepts.map((c) => [c.title, c.placed, c.practice])).toEqual([
      ["Limits", true, 0],
      ["Continuity", true, 0],
    ]);
    expect(card.passedBy).toBe("placement");
  });

  it("a pass after a roadmap change isn't credited to the earlier checkpoint", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    store.db.run(
      "INSERT INTO assessments (id, goal_id, kind, milestone_id, status, concept_ids, result, score, created_at, finished_at) VALUES ('a1', ?, 'checkpoint', 'm1', 'done', '[]', ?, 1, ?, ?)",
      goal.id,
      JSON.stringify({ passed: true, placed: [], concepts: [] }),
      clock.toISOString(),
      clock.toISOString(),
    );
    pass();
    expect(cards(goal.id)[0]!.card.passedBy).toBe("checkpoint");
    // Undone, then passed again without a checkpoint.
    store.db.run("UPDATE milestones SET passed_at = NULL WHERE id = 'm1'");
    tick(30);
    pass();
    const [now, before] = cards(goal.id);
    expect([now!.current, now!.card.passedBy, now!.card.checkpoint]).toEqual([true, "placement", null]);
    expect([before!.current, before!.card.passedBy]).toEqual([false, "checkpoint"]);
  });

  it("counts practice answers only, not a check's or an exam's", () => {
    const { goal, limits, continuity } = goalWithMilestone();
    good(limits, 6);
    good(continuity, 6);
    store.recordEvidence(limits, { kind: "assessment", score: 1, grader: "deterministic", artifactRef: "item:exam-1" });
    tick(1);
    pass();
    expect(cards(goal.id)[0]!.card.concepts.map((c) => c.practice)).toEqual([6, 6]);
  });
});
