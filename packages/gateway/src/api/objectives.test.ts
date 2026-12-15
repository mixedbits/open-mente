import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { lastObjectiveCheck } from "./practice-concept.ts";
import { sessionView } from "./session-view.ts";

let home: string;
let store: Store;
let clock = new Date("2026-12-07T17:50:00Z");

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-gi3-"));
  store = new Store(statePath(home), () => clock);
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [] });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const lesson = (named: boolean) => ({
  title: "Limits",
  objectives: ["You will be able to compute a limit.", "You will be able to explain why it exists."],
  checkQuestions: [
    { kind: "problem", question: "Compute it.", rubric: ["2"], ...(named ? { objective: "O1" } : {}) },
    { kind: "explain", question: "Why?", rubric: ["because"], ...(named ? { objective: "O2" } : {}) },
    { kind: "explain", question: "Another?", rubric: ["x"], extra: true },
  ],
});

/** A started lesson on the concept, with these check answers. */
function lessonOn(goalId: string, conceptId: string, named: boolean, checks: { index: number; score: number }[]): string {
  const id = store.createSession(goalId, "h", { focus: { conceptId, title: "Limits" } });
  store.updateSession(id, { status: "active", startedAt: true, assets: { lesson: lesson(named), itemIds: [], models: {}, rejectedPractice: 0 }, progress: { checks: checks.map((c) => ({ ...c, answer: "a", feedback: "f", misconception: null })) } });
  clock = new Date(clock.getTime() + 60_000);
  return id;
}

describe("results by objective (GI3)", () => {
  it("tells the browser which objective each check question serves", () => {
    const g = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const c = store.addConcept(g.id, { title: "Limits", pack: "math", masteryCriteria: "Evaluate limits" });
    const s = store.session(lessonOn(g.id, c, true, []));
    expect(sessionView(store, s, false).lesson!.checkQuestions.map((q) => q.objective)).toEqual(["O1", "O2", undefined]);
  });

  it("gives the concept's page the latest lesson's check that names its objectives, with what was answered", () => {
    const g = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
    const c = store.addConcept(g.id, { title: "Limits", pack: "math", masteryCriteria: "Evaluate limits" });
    expect(lastObjectiveCheck(store, c)).toBeNull();
    lessonOn(g.id, c, true, [{ index: 0, score: 1 }]);
    // A later lesson written before LQ1 (no objectives named), and one not answered yet: passed over.
    lessonOn(g.id, c, false, [{ index: 0, score: 0.2 }]);
    lessonOn(g.id, c, true, []);
    // Only an extra question answered: passed over too.
    lessonOn(g.id, c, true, [{ index: 2, score: 1 }]);
    expect(lastObjectiveCheck(store, c)).toMatchObject({
      objectives: ["You will be able to compute a limit.", "You will be able to explain why it exists."],
      questions: [{ objective: "O1" }, { objective: "O2" }, { extra: true }],
      checks: [{ index: 0, score: 1 }],
    });
  });
});
