import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bandOf } from "../learner/band.ts";
import { Store, type Goal } from "../state/store.ts";
import { estimateCalls } from "../usage/estimate.ts";
import { ConfigSchema } from "../config.ts";
import { sourcesFor } from "../library/library.ts";
import { buildBlueprint, inputsHash } from "./blueprint.ts";
import { guidedExamples, lengthByHours, lengthLine, setLessonLength } from "./lesson-length.ts";
import { lessonRequest } from "./lesson-prompt.ts";
import { lessonOptions } from "./prepare.ts";

let store: Store;
let goal: Goal;
beforeEach(() => {
  store = new Store(":memory:");
  store.saveProfile({ name: null, language: "en", timezone: "UTC", slots: [{ weekday: 1, start: "18:00", minutes: 60 }] });
  goal = store.createGoal({ kind: "competence", statement: "Discrete math", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
});
afterEach(() => store.close());

describe("how long a lesson is (LL1)", () => {
  /** What the writer is asked for the concept, as its lesson would be built now. */
  const asked = (id: string) => {
    const concepts = store.concepts(goal.id);
    const concept = concepts.find((c) => c.id === id)!;
    const bp = buildBlueprint(store, goal.id, new Date(), id);
    return lessonRequest(goal, concept, lessonOptions(store, goal, concept, concepts, bp, sourcesFor(store, id)));
  };
  const minutes = (id: string) => Number(/about (\d+) minutes/.exec(asked(id))![1]);

  it("follows the concept's study hours", () => {
    expect([null, 1, 2, 3, 6, 7, 40].map(lengthByHours)).toEqual(["standard", "short", "short", "standard", "standard", "long", "long"]);
    const [small, middle, big] = [1.5, 4, 9].map((estHours, i) => store.addConcept(goal.id, { title: `C${i}`, pack: "math", masteryCriteria: "Do it.", estHours }));
    expect(minutes(small!)).toBeLessThan(minutes(middle!));
    expect(minutes(middle!)).toBeLessThan(minutes(big!));
    expect(asked(small!)).toContain("This is a short lesson");
    expect(asked(middle!)).not.toMatch(/This is a (short|long) lesson/);
    expect(asked(big!)).toContain("5 or 6 sections and 3 or 4 worked examples");
  });

  it("is what the learner chose, and a lesson prepared before is out of date; automatic again when they say so", () => {
    const id = store.addConcept(goal.id, { title: "Induction", pack: "math", masteryCriteria: "Prove.", estHours: 1 });
    const hash = () => inputsHash(store, buildBlueprint(store, goal.id, new Date(), id));
    const before = hash();
    setLessonLength(store, id, "long");
    expect(store.concepts(goal.id)[0]).toMatchObject({ lessonLength: "long", autoLength: "short" });
    expect(asked(id)).toContain("This is a long lesson");
    expect(hash()).not.toBe(before);
    // The length its hours give, chosen by name, changes nothing: a lesson prepared stays good.
    setLessonLength(store, id, "short");
    expect(hash()).toBe(before);
    setLessonLength(store, id, null);
    expect(asked(id)).toContain("This is a short lesson");
    expect(hash()).toBe(before);
  });

  it("stays short for the youngest, whatever is asked", () => {
    expect(lengthLine("long", bandOf("1"))).toBeNull();
    expect(lengthLine("long", bandOf("11"))).toContain("long lesson");
    expect(guidedExamples("long", bandOf("1"))).toBe("two or three");
    expect(guidedExamples("long", bandOf("11"))).toBe("three or four");
  });
});

describe("what a tutor's reply costs goes by replies like it (FX7)", () => {
  it("doesn't count a research space's questions, with their documents, in a lesson's", async () => {
    const config = ConfigSchema.parse({ models: { primary: "anthropic/claude-sonnet-5-6" } });
    const space = store.createGoal({ kind: "competence", statement: "A paper", weeklyHours: 1, targetLevel: "working", mode: "relaxed", language: "en" });
    store.db.run("UPDATE goals SET space = 1 WHERE id = ?", space.id);
    const session = store.createSession(goal.id, "h", {} as never);
    const call = (goalId: string, sessionId: string | null, input: number, cached: number) =>
      store.db.run("INSERT INTO model_calls (ts, purpose, provider, model, input, output, cache_read, cache_write, duration_ms, status, fallback, background, goal_id, session_id) VALUES (?, 'tutor', 'anthropic', 'claude-sonnet-5-6', ?, 300, ?, 0, 10, 'ok', 0, 0, ?, ?)", new Date().toISOString(), input, cached, goalId, sessionId);
    for (let i = 0; i < 5; i++) {
      call(space.id, null, 2000, 81_000);
      call(goal.id, session, 5000, 0);
      call(goal.id, null, 1500, 0);
    }
    const tokens = async (among?: "lesson" | "plain") => (await estimateCalls({ db: store.db, config }, [{ purpose: "tutor", calls: [1, 1], ...(among ? { among } : {}) }])).tokens;
    expect((await tokens())[1]).toBeGreaterThan(30_000);
    expect(await tokens("lesson")).toEqual([Math.round(5300 * 0.8), Math.round(5300 * 1.3)]);
    const plain = [Math.round(1800 * 0.8), Math.round(1800 * 1.3)];
    expect(await tokens("plain")).toEqual(plain);
    // Nor once the space is deleted, its calls kept.
    store.db.run("DELETE FROM goals WHERE id = ?", space.id);
    expect(await tokens("plain")).toEqual(plain);
  });
});
