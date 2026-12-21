import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { courseDocsDir, courseDocumentsForConcept } from "./documents.ts";
import { chosenFileNames, dropChosenFiles, fileKey, keepChosenFile } from "./files.ts";

const PDF = Buffer.from("%PDF-1.4\n%%EOF").toString("base64");
const PAGES = [
  "Propositions. A proposition is a statement that is either true or false.",
  "Truth tables. A truth table lists the value of a compound proposition for every assignment.",
  "Induction. A proof by induction shows the base case, then that each case implies the next.",
];

describe("fileKey", () => {
  it("matches a cell's file name without its folder or its case, and never a link", () => {
    expect(fileKey("readings/Week 3.PDF")).toBe("week 3.pdf");
    expect(fileKey(" notes\\book.pdf ")).toBe("book.pdf");
    expect(fileKey("https://course.test/book.pdf")).toBeNull();
  });
});

describe("files chosen with a course's CSV at Create (SC2c)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-course-files-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
    store = new Store(statePath(home));
    server = createGateway({ token: TEST_TOKEN, home, store, fetchPage: async () => new Response("no", { status: 404 }), streamer: { streamSimple: () => { throw new Error("no model is called"); } } });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  /** A course whose first two lessons read one book by its pages, a third a text file, a fourth a file not chosen. */
  async function course() {
    const goal = store.createGoal({ kind: "course", statement: "Discrete mathematics", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const lesson = (title: string, resources: string[], pages: string | null) => ({ title, ref: title, description: null, resources, pages });
    const outline = { groups: [{ title: null, lessons: [lesson("Propositions", ["Book.pdf"], "1–2"), lesson("Induction", ["readings/book.pdf"], "3"), lesson("Sets", ["sets.txt"], null), lesson("Graphs", ["graphs.pdf"], null)] }] };
    const { plan } = await (await post(`/api/goals/${goal.slug}/plan/outline`, outline)).json();
    // Chosen at Create, once the draft is made: before the roadmap is approved.
    expect((await post(`/api/goals/${goal.slug}/course-files`, { name: "book.pdf", data: PDF })).status).toBe(200);
    expect((await post(`/api/goals/${goal.slug}/course-files`, { name: "Sets.txt", text: "Sets. A set is a collection of distinct objects." })).status).toBe(200);
    expect((await post(`/api/goals/${goal.slug}/course-files`, { name: "x.pdf", data: Buffer.from("not a pdf").toString("base64") })).status).toBe(400);
    expect((await post(`/api/goals/${goal.slug}/course-files`, { name: "y.pdf" })).status).toBe(400);
    expect((await post(`/api/goals/${goal.slug}/plan/${plan.id}/approve`)).status).toBe(200);
    const list = async () => (await (await fetch(`${base}/api/goals/${goal.slug}/course-resources`)).json()).resources as { id: number; status: string; chosen: boolean; sourceId: number | null; documentId: number | null }[];
    const concept = (title: string) => store.concepts(goal.id).find((c) => c.title === title)!;
    return { goal, list, concept };
  }

  it("reads a chosen PDF once for every row naming it, each at its own pages, and lets the chosen file go", async () => {
    const { goal, list, concept } = await course();
    const before = await list();
    expect(before.map((r) => r.chosen)).toEqual([true, true, true, false]);

    const got = await post(`/api/course-resources/${before[0]!.id}/download`);
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(decodeURIComponent(got.headers.get("x-resource-name")!)).toBe("book.pdf");
    const kept = (await (await post(`/api/course-resources/${before[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: "" })).json()).resource;
    expect(kept.status).toBe("kept");

    const after = await list();
    // The other row naming it has it too, at its own page: kept once.
    expect(after[1]).toMatchObject({ status: "kept", sourceId: kept.sourceId, documentId: kept.documentId, chosen: false });
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM course_documents WHERE goal_id = ?", goal.id)!.n).toBe(1);
    expect(courseDocumentsForConcept(store, concept("Induction"))!.prompt).toContain("<<<page 3\nInduction.");
    expect(courseDocumentsForConcept(store, concept("Induction"))!.prompt).not.toContain("Truth tables");
    expect(await readdir(courseDocsDir(home, goal.id))).toEqual([`d${kept.documentId}.pdf`]);

    // A text file is kept as its text at once; the file not chosen waits for Add the file.
    const sets = (await (await post(`/api/course-resources/${after[2]!.id}/download`)).json()).resource;
    expect(sets).toMatchObject({ status: "kept", chosen: false });
    expect((await post(`/api/course-resources/${after[3]!.id}/download`)).status).toBe(400);
    expect(store.db.all("SELECT name FROM course_files WHERE goal_id = ?", goal.id)).toEqual([]);
  });

  it("a file added on one row is kept for every row naming it", async () => {
    const { list } = await course();
    const rows = await list();
    await post(`/api/course-resources/${rows[1]!.id}/file`, { data: PDF });
    await post(`/api/course-resources/${rows[1]!.id}/document`, { title: "Induction: book.pdf", pages: PAGES, url: null });
    const after = await list();
    expect(after[0]).toMatchObject({ status: "kept", sourceId: after[1]!.sourceId });
  });

  it("keeps a row once when it is read twice (two tabs), and lets the chosen file go when the text is added instead", async () => {
    const { goal, list } = await course();
    const rows = await list();
    // Both tabs downloaded it before either kept it.
    await post(`/api/course-resources/${rows[0]!.id}/download`);
    const first = (await (await post(`/api/course-resources/${rows[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: null })).json()).resource;
    const second = (await (await post(`/api/course-resources/${rows[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: null })).json()).resource;
    expect(second).toMatchObject({ sourceId: first.sourceId, documentId: first.documentId });
    expect(store.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM library_sources WHERE goal_id = ?", goal.id)!.n).toBe(1);
    // The text file's row given text another way (Add the file): its chosen copy goes too.
    await post(`/api/course-resources/${rows[2]!.id}/text`, { title: "Sets: notes", text: "Sets, as the learner's own notes give them.", url: null });
    expect(store.db.all("SELECT name FROM course_files WHERE goal_id = ?", goal.id)).toEqual([]);
  });
});

describe("files chosen with a CSV, when the roadmap approved isn't the CSV's", () => {
  it("are let go", async () => {
    const home = await mkdtemp(join(tmpdir(), "om-course-files-"));
    const store = new Store(statePath(home));
    try {
      const goal = store.createGoal({ kind: "course", statement: "Discrete mathematics", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
      await keepChosenFile(store, home, goal.id, { name: "book.pdf", pdf: Buffer.from(PDF, "base64") }, new Date());
      expect(chosenFileNames(store, goal.id).size).toBe(1);
      await dropChosenFiles(store, home, goal.id);
      expect(chosenFileNames(store, goal.id).size).toBe(0);
      expect(await readdir(courseDocsDir(home, goal.id))).toEqual([]);
    } finally {
      store.close();
      await rm(home, { recursive: true, force: true });
    }
  });
});
