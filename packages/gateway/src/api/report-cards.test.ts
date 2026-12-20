import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { goalDir } from "../workspace/write.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

// A report card as a PDF (GI6b): saved in the goal's folder, by the milestone and the learner's name.

let home: string;
let store: Store;
let server: Server;
let base: string;
const shown: string[] = [];

beforeEach(async () => {
  shown.length = 0;
  home = await mkdtemp(join(tmpdir(), "om-gi6b-"));
  store = new Store(statePath(home));
  store.saveProfile({ name: "Maya", language: "en", timezone: "UTC", slots: [] });
  server = createGateway({ token: TEST_TOKEN, home, store, reveal: async (dir: string) => void shown.push(dir) } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  store.close();
  await rm(home, { recursive: true, force: true });
});

/** A goal with one milestone passed, and its card. */
async function passedMilestone() {
  const goal = store.createGoal({ kind: "competence", statement: "Calculus", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "en" });
  const conceptId = store.addConcept(goal.id, { title: "Limits", pack: "math", masteryCriteria: "Limits" });
  store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position, passed_at) VALUES ('m1', ?, 'Foundations', 'Show it', 0, '2026-12-07T17:00:00.000Z')", goal.id);
  store.db.run("INSERT INTO milestone_concepts (milestone_id, concept_id) VALUES ('m1', ?)", conceptId);
  const { cards } = (await (await fetch(`${base}/api/goals/${goal.slug}/report-cards`)).json()) as { cards: { card: { passedAt: string } }[] };
  return { goal, passedAt: cards[0]!.card.passedAt };
}

const save = (slug: string, milestoneId: string, body: unknown) =>
  fetch(`${base}/api/goals/${slug}/report-cards/${milestoneId}/pdf`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("a report card as a PDF (GI6b)", () => {
  it("is saved in the goal's folder under report-cards/, by the milestone and the learner's name, and that folder shown", async () => {
    const { goal, passedAt } = await passedMilestone();
    const res = await save(goal.slug, "m1", { passedAt, blocks: [{ kind: "paragraph", text: "Passed." }, { kind: "table", head: ["Concept", "Level"], rows: [["Limits", "Proficient"]] }] });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as { file: string; shown: boolean };
    expect(saved).toMatchObject({ file: "report-card-foundations-maya-2026-12-07.pdf", shown: true });
    const dir = join(goalDir(home, goal.slug), "report-cards");
    expect(shown).toEqual([dir]);
    expect((await readFile(join(dir, saved.file))).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("names a milestone in another script by its id, without an accent turned into a hyphen", async () => {
    const goal = store.createGoal({ kind: "competence", statement: "Математика", weeklyHours: 2, targetLevel: "working", mode: "relaxed", language: "ru" });
    for (const [id, title, at] of [["m-a1", "Пределы", "2026-12-07"], ["m-b2", "Límites al infinito", "2026-12-08"]] as const) {
      store.db.run("INSERT INTO milestones (id, goal_id, title, checkpoint, position, passed_at) VALUES (?, ?, ?, 'x', 0, ?)", id, goal.id, title, `${at}T10:00:00.000Z`);
    }
    const { cards } = (await (await fetch(`${base}/api/goals/${goal.slug}/report-cards`)).json()) as { cards: { milestoneId: string; card: { passedAt: string } }[] };
    const files = [];
    for (const c of cards) files.push(((await (await save(goal.slug, c.milestoneId, { passedAt: c.card.passedAt, blocks: [] })).json()) as { file: string }).file);
    expect(files.sort()).toEqual(["report-card-limites-al-infinito-maya-2026-12-08.pdf", "report-card-milestone-m-a1-maya-2026-12-07.pdf"]);
  });

  it("is made only of a card that is kept, from text in the shape it expects", async () => {
    const { goal, passedAt } = await passedMilestone();
    expect((await save(goal.slug, "m1", { passedAt: "2020-01-01T00:00:00.000Z", blocks: [] })).status).toBe(404);
    expect((await save(goal.slug, "nope", { passedAt, blocks: [] })).status).toBe(404);
    expect((await save("nope", "m1", { passedAt, blocks: [] })).status).toBe(404);
    expect((await save(goal.slug, "m1", { passedAt, blocks: [{ kind: "script", text: "x" }] })).status).toBe(400);
    expect((await save(goal.slug, "m1", { passedAt, blocks: Array.from({ length: 61 }, () => ({ kind: "paragraph", text: "x" })) })).status).toBe(400);
    expect(shown).toEqual([]);
    // A long list of mix-ups is a card's own, and is taken.
    expect((await save(goal.slug, "m1", { passedAt, blocks: [{ kind: "list", items: Array.from({ length: 300 }, (_, i) => `Mix-up ${i}`) }] })).status).toBe(200);
  });
});

describe("recalibrating a report card", () => {
  const recalibrate = (slug: string, milestoneId: string, body: unknown) =>
    fetch(`${base}/api/goals/${slug}/report-cards/${milestoneId}/recalibrate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("builds the current card again under today's grading, keeps it, and refuses any other", async () => {
    const { goal, passedAt } = await passedMilestone();
    // A card kept under older rules: its concept read as mastered then.
    const kept = JSON.parse(store.db.get<{ card: string }>("SELECT card FROM milestone_reports WHERE milestone_id = 'm1'")!.card);
    kept.concepts[0].level = "mastered";
    store.db.run("UPDATE milestone_reports SET card = ? WHERE milestone_id = 'm1'", JSON.stringify(kept));

    const res = await recalibrate(goal.slug, "m1", { passedAt });
    expect(res.status).toBe(200);
    const { card } = (await res.json()) as { card: { current: boolean; card: { passedAt: string; concepts: { level: string | null }[] } } };
    expect(card).toMatchObject({ current: true, card: { passedAt } });
    // Built again from the work recorded by the pass (none): no longer mastered, and kept so.
    expect(card.card.concepts[0]!.level).not.toBe("mastered");
    const { cards } = (await (await fetch(`${base}/api/goals/${goal.slug}/report-cards`)).json()) as { cards: { card: { concepts: { level: string | null }[] } }[] };
    expect(cards).toHaveLength(1);
    expect(cards[0]!.card.concepts[0]!.level).toBe(card.card.concepts[0]!.level);

    // The card keeps what it was about: a concept made optional and renamed since stays, by its name at the pass.
    store.db.run("UPDATE concepts SET optional = 1, title = 'Limits, renamed' WHERE goal_id = ?", goal.id);
    const again = (await (await recalibrate(goal.slug, "m1", { passedAt })).json()) as { card: { card: { concepts: { title: string }[]; milestoneTitle: string } } };
    expect(again.card.card.concepts.map((c) => c.title)).toEqual(["Limits"]);
    expect(again.card.card.milestoneTitle).toBe("Foundations");

    // Not a pass the milestone has now (an earlier card), not a milestone or goal there is, nor without saying which.
    expect((await recalibrate(goal.slug, "m1", { passedAt: "2020-01-01T00:00:00.000Z" })).status).toBe(409);
    expect((await recalibrate(goal.slug, "nope", { passedAt })).status).toBe(409);
    expect((await recalibrate("nope", "m1", { passedAt })).status).toBe(404);
    expect((await recalibrate(goal.slug, "m1", {})).status).toBe(400);
  });
});
