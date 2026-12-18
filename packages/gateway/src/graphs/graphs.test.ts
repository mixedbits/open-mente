import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

let home: string;
let store: Store;
let server: Server;
let base: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-graphs-"));
  store = new Store(statePath(home));
  server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() } } as never);
  base = `http://127.0.0.1:${await listen(server, 0)}`;
});
afterEach(async () => {
  await new Promise((done) => server.close(done));
  store.close();
  await rm(home, { recursive: true, force: true });
});

const goal = (statement = "Learn calculus") => store.createGoal({ kind: "competence", statement, weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });
const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** A worksheet of one problem for a goal. */
function worksheetOf(goalId: string): string {
  const concept = store.addConcept(goalId, { title: "Adding", pack: "math", masteryCriteria: "Add two numbers" });
  const item = store.addItem(concept, "math", "numeric", { type: "numeric", prompt: "Compute $1 + 1$.", answer: "2", check: "1 + 1", solution: "Add them.", hints: [], difficulty: 1 }, 1, null);
  return store.db.tx(() => store.createWorksheet(goalId, "Sheet", [item])).id;
}

describe("saved graphs (GC6)", () => {
  it("keeps a graph with a lesson, the notebook or the goal, and lists them to open again", async () => {
    const g = goal();
    const sessionId = store.createSession(g.id, "hash", {});
    const graph = { text: "y = a*x^2\ny = 2x", range: { min: -3, max: 3 }, sliders: { a: { value: 1.5, min: -10, max: 10, step: 0.1 } } };
    let res = await send("POST", `/api/goals/${g.slug}/graphs`, { ...graph, place: "lesson", sessionId, title: "Parabola and line" });
    expect(res.status).toBe(201);
    const { graph: saved } = (await res.json()) as { graph: { id: number; place: string; sessionId: string; title: string } };
    expect(saved).toMatchObject({ place: "lesson", sessionId, title: "Parabola and line" });
    res = await send("POST", `/api/goals/${g.slug}/graphs`, { text: "y = sin(x)", range: { min: 0, max: 6 }, place: "notebook" });
    expect(((await res.json()) as { graph: { title: string } }).graph.title).toBe("y = sin(x)");
    await send("POST", `/api/goals/${g.slug}/graphs`, { text: "r = 2", range: { min: -10, max: 10 }, place: "goal" });
    const { graphs } = (await (await send("GET", `/api/goals/${g.slug}/graphs`)).json()) as { graphs: { place: string; text: string; range: unknown; sliders: unknown }[] };
    expect(graphs.map((x) => x.place)).toEqual(["goal", "notebook", "lesson"]);
    expect(graphs[2]).toMatchObject({ text: graph.text, range: graph.range, sliders: graph.sliders });
    // Another goal's lists are its own.
    const other = goal("Learn statistics");
    expect(((await (await send("GET", `/api/goals/${other.slug}/graphs`)).json()) as { graphs: unknown[] }).graphs).toEqual([]);
    // Deleted.
    expect((await send("DELETE", `/api/graphs/${saved.id}`)).status).toBe(200);
    expect((await send("DELETE", `/api/graphs/${saved.id}`)).status).toBe(404);
  });

  it("refuses a graph that isn't sensible, or a lesson of another goal", async () => {
    const g = goal();
    const other = goal("Learn statistics");
    const elsewhere = store.createSession(other.id, "hash", {});
    expect((await send("POST", `/api/goals/${g.slug}/graphs`, { text: "y = x", range: { min: 2, max: 1 }, place: "goal" })).status).toBe(400);
    expect((await send("POST", `/api/goals/${g.slug}/graphs`, { text: "", range: { min: -1, max: 1 }, place: "goal" })).status).toBe(400);
    expect((await send("POST", `/api/goals/${g.slug}/graphs`, { text: "y = x", range: { min: -1, max: 1 }, place: "lesson" })).status).toBe(400);
    expect((await send("POST", `/api/goals/${g.slug}/graphs`, { text: "y = x", range: { min: -1, max: 1 }, place: "lesson", sessionId: elsewhere })).status).toBe(400);
  });

  it("puts a saved graph on a worksheet of its goal, once, and takes it off", async () => {
    const g = goal();
    const sheet = worksheetOf(g.id);
    const saved = ((await (await send("POST", `/api/goals/${g.slug}/graphs`, { text: "y = x^2", range: { min: -2, max: 2 }, place: "goal" })).json()) as { graph: { id: number } }).graph;
    let res = await send("POST", `/api/worksheets/${sheet}/graphs`, { graphId: saved.id });
    expect(((await res.json()) as { graphs: { id: number }[] }).graphs.map((x) => x.id)).toEqual([saved.id]);
    res = await send("POST", `/api/worksheets/${sheet}/graphs`, { graphId: saved.id });
    expect(((await res.json()) as { graphs: unknown[] }).graphs).toHaveLength(1);
    // A graph of another goal isn't put on it.
    const other = goal("Learn statistics");
    const theirs = ((await (await send("POST", `/api/goals/${other.slug}/graphs`, { text: "y = x", range: { min: -2, max: 2 }, place: "goal" })).json()) as { graph: { id: number } }).graph;
    expect((await send("POST", `/api/worksheets/${sheet}/graphs`, { graphId: theirs.id })).status).toBe(400);
    // Taken off and others put on: they stay in the order they were put there.
    const more = async (text: string) => ((await (await send("POST", `/api/goals/${g.slug}/graphs`, { text, range: { min: -2, max: 2 }, place: "goal" })).json()) as { graph: { id: number } }).graph.id;
    const b = await more("y = 2x");
    const c = await more("y = 3x");
    await send("POST", `/api/worksheets/${sheet}/graphs`, { graphId: b });
    await send("DELETE", `/api/worksheets/${sheet}/graphs/${saved.id}`);
    res = await send("POST", `/api/worksheets/${sheet}/graphs`, { graphId: c });
    expect(((await res.json()) as { graphs: { id: number }[] }).graphs.map((x) => x.id)).toEqual([b, c]);
    res = await send("DELETE", `/api/worksheets/${sheet}/graphs/${b}`);
    res = await send("DELETE", `/api/worksheets/${sheet}/graphs/${c}`);
    expect(((await res.json()) as { graphs: unknown[] }).graphs).toEqual([]);
    expect((await send("GET", `/api/worksheets/nope/graphs`)).status).toBe(404);
  });
});
