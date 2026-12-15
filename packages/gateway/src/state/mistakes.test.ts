import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { statePath } from "./db.ts";
import { Store } from "./store.ts";

let home: string;
let store: Store;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-gi4-"));
  store = new Store(statePath(home), () => new Date("2026-12-07T17:50:00Z"));
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [] });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const goal = (statement: string) => store.createGoal({ kind: "competence", statement, weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });

describe("patterns in mistakes (GI4)", () => {
  it("groups this learner's open mix-ups that come back across concepts and goals; resolved ones and another learner's are left out", () => {
    const me = store.currentLearner()!.id;
    const calc = goal("Calculus");
    const physics = goal("Physics");
    const a = store.addConcept(calc.id, { title: "Chain rule", pack: "math", masteryCriteria: "x" });
    const b = store.addConcept(physics.id, { title: "Related rates", pack: "math", masteryCriteria: "x" });
    const c = store.addConcept(calc.id, { title: "Limits", pack: "math", masteryCriteria: "x" });
    store.addMisconception(a, "forgets to multiply by the inner derivative");
    store.addMisconception(b, "forgets to multiply by the inner function's derivative");
    store.resolveMisconception(store.addMisconception(c, "forgets to multiply by the inner derivative"));
    expect(store.recurringMixUps(me)).toEqual([
      {
        description: "forgets to multiply by the inner derivative",
        concepts: [
          { id: a, title: "Chain rule", goal: "Calculus", goalSlug: calc.slug, description: "forgets to multiply by the inner derivative" },
          { id: b, title: "Related rates", goal: "Physics", goalSlug: physics.slug, description: "forgets to multiply by the inner function's derivative" },
        ],
      },
    ]);
    store.addLearner({ name: "Another", language: "en", timezone: "UTC", slots: [] });
    expect(store.recurringMixUps(store.currentLearner()!.id)).toEqual([]);
  });
});
