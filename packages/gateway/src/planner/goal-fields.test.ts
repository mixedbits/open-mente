import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { statePath } from "../state/db.ts";
import { currentUsageScope, type UsageScope } from "../usage/scope.ts";
import { Store } from "../state/store.ts";
import { sortedFields, sortGoalFields } from "./goal-fields.ts";
import { needsFieldSort, runPlanBuild } from "./run-build.ts";
import { estimateGoalPlan } from "../goal/plan-estimate.ts";

// A goal the field lists can't place is sorted into fields by one small call (PO4).

const config = ConfigSchema.parse({ models: { primary: "ollama/test" } });

const DRAFT = JSON.stringify({
  summary: "Cells, then the molecules in them.",
  capstone: { description: "Explain a pathway.", rubric: ["Correct", "Clear"] },
  concepts: [
    { key: "cells", title: "Células", masteryCriteria: "Describe a cell", estHours: 3, pack: "science" },
    { key: "proteins", title: "Proteínas", masteryCriteria: "Describe a protein", estHours: 3, pack: "science", prereqs: ["cells"] },
    { key: "enzymes", title: "Enzimas", masteryCriteria: "Explain an enzyme", estHours: 3, pack: "science", prereqs: ["proteins"] },
  ],
  milestones: [{ title: "Base", conceptKeys: ["cells", "proteins", "enzymes"], checkpoint: "Describe a cell" }],
});

/** Answers the sorting call with `fields` (or fails it), and the planner with a draft; keeps what each was sent. */
function model(fields: string[] | "fail"): Streamer & { sorts: string[]; plans: string[]; scopes: UsageScope[] } {
  const sorts: string[] = [];
  const plans: string[] = [];
  const scopes: UsageScope[] = [];
  return {
    sorts,
    plans,
    scopes,
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        const user = String(c.messages[0]!.content);
        if ((c.systemPrompt ?? "").startsWith("You sort a learning goal")) {
          sorts.push(user);
          scopes.push(currentUsageScope());
          if (fields === "fail") throw new Error("model down");
          yield { type: "text_delta", delta: JSON.stringify({ fields }) };
        } else {
          plans.push(user);
          yield { type: "text_delta", delta: "```json\n" + DRAFT + "\n```" };
        }
        yield { type: "done", reason: "stop" };
      })(),
  };
}

let home: string;
let store: Store;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-goal-fields-"));
  store = new Store(statePath(home));
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

const goal = (statement: string) => store.createGoal({ kind: "competence", statement, weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "es" });
let n = 0;
function sortedGoal(statement: string, field: string, title: string) {
  const g = goal(statement);
  const sub = `sub-${++n}`;
  store.db.run("INSERT INTO subfields (id, field, name, ladder, created_at) VALUES (?, ?, ?, 'academic', ?)", sub, field, `${field} ${n}`, new Date().toISOString());
  const id = store.addConcept(g.id, { title, pack: "general", masteryCriteria: "Can do it" });
  store.db.run("UPDATE concepts SET subfield_id = ? WHERE id = ?", sub, id);
}

const build = (g: ReturnType<typeof goal>, streamer: Streamer) => runPlanBuild({ store, streamer, home }, config, g, null, new AbortController().signal, () => {});

describe("the fields a model sorts a goal into (PO4)", () => {
  it("keeps only names from the list, two at most, for the words it was asked about", async () => {
    const g = goal("Aprender bioquímica");
    expect(sortedFields(store.db, g.id, "Aprender bioquímica")).toBeNull();
    const fields = await sortGoalFields({ streamer: model([" biology", "Cooking", "Chemistry", "Physics", "General"]), config, db: store.db }, g.id, "Aprender bioquímica");
    expect(fields).toEqual(["Biology", "Chemistry"]);
    expect(sortedFields(store.db, g.id, "Aprender bioquímica")).toEqual(["Biology", "Chemistry"]);
    // Other words: not sorted for them.
    expect(sortedFields(store.db, g.id, "Aprender astronomía")).toBeNull();
  });

  it("asks once before a goal the words can't place is planned, and its roadmap is offered what touches it", async () => {
    sortedGoal("Biología celular", "Biology", "La membrana celular");
    sortedGoal("Historia del arte", "Art", "Monet y la luz");
    const g = goal("Aprender bioquímica");
    expect(needsFieldSort(store, g)).toBe(true);
    const m = model(["Biology"]);
    expect(await build(g, m)).toMatchObject({ type: "done" });
    expect(m.sorts).toHaveLength(1);
    expect(m.sorts[0]).toContain("Aprender bioquímica");
    // Its cost is the goal's, and counted on its own.
    expect(m.scopes[0]).toMatchObject({ goalId: g.id, purpose: "goal_fields", role: "planner" });
    expect(m.plans[0]).toContain("La membrana celular");
    expect(m.plans[0]).not.toContain("Monet");
    // Asked already for these words: not again, and the estimate no longer counts it.
    expect(needsFieldSort(store, g)).toBe(false);
  });

  it("is counted in the roadmap's estimate only while it will be made", async () => {
    const g = goal("Aprender bioquímica");
    const ctx = { db: store.db, config };
    const before = await estimateGoalPlan(store, ctx, g);
    await sortGoalFields({ streamer: model(["Biology"]), config, db: store.db }, g.id, "Aprender bioquímica");
    const after = await estimateGoalPlan(store, ctx, g);
    // One call, certain to be made: counted at both ends.
    expect(before.tokens[0]).toBeGreaterThan(after.tokens[0]);
    expect(before.tokens[1]).toBeGreaterThan(after.tokens[1]);
  });

  it("isn't asked for a goal whose words tell its fields", async () => {
    const g = goal("Learn biochemistry");
    expect(needsFieldSort(store, g)).toBe(false);
    const m = model(["Biology"]);
    await build(g, m);
    expect(m.sorts).toHaveLength(0);
  });

  it("plans as before when the call fails: every concept offered", async () => {
    sortedGoal("Historia del arte", "Art", "Monet y la luz");
    const g = goal("Aprender bioquímica");
    const m = model("fail");
    expect(await build(g, m)).toMatchObject({ type: "done" });
    expect(m.plans[0]).toContain("Monet");
  });
});
