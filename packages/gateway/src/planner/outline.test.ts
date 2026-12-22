import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { orderedConcepts } from "./draft.ts";
import { draftFromOutline, LESSON_HOURS, OutlineSchema, type Outline } from "./outline.ts";

/** MIT 6.042's first two parts, as the page reads them from the course's CSV. */
const MCS: Outline = OutlineSchema.parse({
  groups: [
    {
      title: "Part I: Proofs",
      lessons: [
        { title: "Propositions", ref: "Part I: Proofs, Chapter 1: Propositions", description: null },
        { title: "Induction", ref: "Part I: Proofs, Chapter 3: Induction", description: null },
        { title: "Number theory", ref: "Part I: Proofs, Chapter 4: Number theory", description: null },
      ],
    },
    {
      title: "Part II: Structures",
      lessons: [
        { title: "Graph theory", ref: "Part II: Structures, Chapter 5: Graph theory", description: null },
        { title: "State machines", ref: "Part II: Structures, Chapter 8: State machines", description: "Invariants, and programs as state machines" },
      ],
    },
  ],
});

describe("draftFromOutline", () => {
  let store: Store;
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-outline-"));
    store = new Store(statePath(home));
  });
  afterEach(async () => {
    store.close();
    await rm(home, { recursive: true, force: true });
  });

  it("makes a lesson of each row in the CSV's order and a milestone of each group, by code", () => {
    const goal = store.createGoal({ kind: "course", statement: "Mathematics for Computer Science (MIT 6.042)", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const draft = draftFromOutline(MCS, goal);
    expect(orderedConcepts(draft).map((c) => c.title)).toEqual(["Propositions", "Induction", "Number theory", "Graph theory", "State machines"]);
    expect(draft.milestones.map((m) => [m.title, m.conceptKeys.length])).toEqual([["Part I: Proofs", 3], ["Part II: Structures", 2]]);
    const [first] = draft.concepts;
    expect(first).toMatchObject({ key: "l1-propositions", anchorRef: "Part I: Proofs, Chapter 1: Propositions", estHours: LESSON_HOURS, prereqs: [] });
    // The goal names its subject: every lesson is in the math pack, also where its own name says nothing.
    expect(new Set(draft.concepts.map((c) => c.pack))).toEqual(new Set(["math"]));
    // A row's description is what mastering it means.
    expect(draft.concepts.at(-1)!.masteryCriteria).toBe("Invariants, and programs as state machines");
  });

  it("doesn't take a description too short to say what mastering it means, or a group's name of one letter", () => {
    const goal = store.createGoal({ kind: "course", statement: "Discrete math", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const lessons = MCS.groups[0]!.lessons.map((l) => ({ ...l, description: "TBD" }));
    const draft = draftFromOutline({ groups: [{ title: "A", lessons }, MCS.groups[1]!], homework: [], exams: [] }, goal);
    expect(draft.concepts[0]!.masteryCriteria).toBe('Explain and use the ideas of "Propositions" as the course teaches them.');
    expect(draft.milestones[0]!.title).toBe("Group 1");
  });

  it("refuses an outline a roadmap can't hold", () => {
    expect(OutlineSchema.safeParse({ groups: [{ title: null, lessons: MCS.groups[1]!.lessons }] }).success).toBe(false);
  });
});

describe("POST /plan/outline", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-outline-api-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
    store = new Store(statePath(home));
    // No model may be called: a stream would fail the test.
    server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => { throw new Error("no model is called"); } } });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const post = (slug: string, body: unknown) => fetch(`${base}/api/goals/${slug}/plan/outline`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("saves the CSV's roadmap as a draft to review, marked as made from it, and only while the goal has none", async () => {
    const goal = store.createGoal({ kind: "course", statement: "Mathematics for Computer Science", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const r = await post(goal.slug, MCS);
    expect(r.status).toBe(200);
    const { plan } = await r.json();
    expect(plan).toMatchObject({ status: "draft", plan: { madeFrom: "csv", model: "", attempts: 0 } });
    expect(plan.plan.timeFit.studyHours).toBe(5 * LESSON_HOURS);
    expect(store.journal(goal.id).at(-1)?.text).toBe("Draft roadmap made from your CSV: 5 lessons in 2 groups.");

    store.approvePlan(goal.id, plan.id);
    expect((await post(goal.slug, MCS)).status).toBe(409);
    expect((await post(goal.slug, { groups: [] })).status).toBe(400);
  });
});
