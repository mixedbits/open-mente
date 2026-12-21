import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import type { StreamEvent, Streamer } from "../models/runtime.ts";
import { statePath } from "../state/db.ts";
import { Store, type Goal } from "../state/store.ts";
import { FillInRefused, fillInDraft } from "./fill-in.ts";
import { draftFromOutline, OutlineSchema } from "./outline.ts";

// A CSV course's draft filled in by the planner (SC1b): the lessons stay the CSV's.

const config = ConfigSchema.parse({ models: { primary: "ollama/test" } });

const OUTLINE = OutlineSchema.parse({
  groups: [
    {
      title: "Week 1",
      lessons: [
        { title: "Vectors", ref: "Week 1: Vectors", description: null },
        { title: "Matrices", ref: "Week 1: Matrices", description: "Matrix products and what they do to vectors" },
      ],
    },
    { title: "Week 2", lessons: [{ title: "Determinants", ref: "Week 2: Determinants", description: null }] },
  ],
});

/** A planner that answers with `lessons`, and keeps what it was sent. */
function planner(lessons: unknown[]): Streamer & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    streamSimple: (_m, c) =>
      (async function* (): AsyncGenerator<StreamEvent> {
        sent.push(String(c.messages[0]!.content));
        yield { type: "text_delta", delta: JSON.stringify({ lessons }) };
        yield { type: "done", reason: "stop" };
      })(),
  };
}

let home: string;
let store: Store;
let goal: Goal;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-fill-in-"));
  store = new Store(statePath(home));
  goal = store.createGoal({ kind: "course", statement: "Linear algebra", weeklyHours: 4, targetLevel: "working", mode: "relaxed", language: "en" });
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});

describe("filling in a CSV course's draft (SC1b)", () => {
  it("keeps the lessons, their order and the groups, and takes what mastering each means, its hours, pack and earlier needs", async () => {
    const draft = draftFromOutline(OUTLINE, goal);
    const [v, m, d] = draft.concepts.map((c) => c.key);
    const model = planner([
      { key: v, title: "Vectors", masteryCriteria: "Add vectors and scale them, by hand and as arrows.", estHours: 2, pack: "math", needs: [] },
      { key: m, title: "matrices", masteryCriteria: "Multiply matrices and say what a product does to a vector.", estHours: 4, pack: "math", needs: [v, d] },
      { key: d, title: "Determinants", masteryCriteria: "Compute a determinant and say what it measures.", estHours: 3, pack: "math", needs: [m] },
    ]);
    const filled = await fillInDraft({ streamer: model, config }, draft, goal);
    expect(filled.draft.concepts.map((c) => c.title)).toEqual(["Vectors", "Matrices", "Determinants"]);
    expect(filled.draft.milestones).toEqual(draft.milestones);
    expect(filled.draft.concepts.map((c) => c.estHours)).toEqual([2, 4, 3]);
    // A later lesson isn't a need: only the earlier one is kept.
    expect(filled.draft.concepts.map((c) => c.prereqs)).toEqual([[], [v], [m]]);
    expect(filled.draft.concepts[1]!.masteryCriteria).toContain("Multiply matrices");
    // The row's description goes to the planner; a lesson with none is sent without one.
    expect(model.sent[0]).toContain("described: Matrix products and what they do to vectors");
    expect(model.sent[0]).toContain(`- ${v}: Vectors (Week 1: Vectors)\n`);
  });

  it("refuses a reply that drops, renames or reorders a lesson", async () => {
    const draft = draftFromOutline(OUTLINE, goal);
    const [v, m, d] = draft.concepts.map((c) => c.key);
    const lesson = (key: string, title: string) => ({ key, title, masteryCriteria: "Something testable here.", estHours: 2, pack: "math", needs: [] });
    for (const lessons of [
      [lesson(v!, "Vectors"), lesson(m!, "Matrices")],
      [lesson(v!, "Vectors"), lesson(m!, "Matrix algebra"), lesson(d!, "Determinants")],
      [lesson(m!, "Matrices"), lesson(v!, "Vectors"), lesson(d!, "Determinants")],
    ]) {
      await expect(fillInDraft({ streamer: planner(lessons), config }, draft, goal)).rejects.toBeInstanceOf(FillInRefused);
    }
  });
});
