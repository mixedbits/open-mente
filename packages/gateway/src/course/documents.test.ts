import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TOKEN } from "../../scripts/test-token.ts";
import { ConfigSchema, saveConfig } from "../config.ts";
import { sourcesFor } from "../library/library.ts";
import type { Fetch } from "../library/reader.ts";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { readingNote } from "../session/lesson-reading.ts";
import { courseDocsDir, courseDocumentsForConcept, pageRange } from "./documents.ts";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0x25, 0x45, 0x4f, 0x46]);
const web: Fetch = async (url) => {
  if (url === "https://course.test/book.pdf") return new Response(PDF as BodyInit, { headers: { "content-type": "application/pdf" } });
  return new Response("Sign in", { status: 403, headers: { "content-type": "text/html" } });
};
const PAGES = [
  "Propositions. A proposition is a statement that is either true or false, such as 2 + 3 = 5.",
  "Truth tables. A truth table lists the value of a compound proposition for every assignment to its parts.",
  "Induction. A proof by induction shows the base case, then that each case implies the next one.",
];
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001", "hex").toString("base64");

describe("pageRange", () => {
  it("reads a row's pages as a course writes them, and nothing else", () => {
    expect(pageRange("12–30")).toEqual({ from: 12, to: 30 });
    expect(pageRange("pp. 4-9")).toEqual({ from: 4, to: 9 });
    expect(pageRange("page 7")).toEqual({ from: 7, to: 7 });
    expect(pageRange("ch. 3")).toBeNull();
    expect(pageRange("30–12")).toBeNull();
  });
});

describe("a course's PDFs kept as documents (SC2b)", () => {
  let home: string;
  let store: Store;
  let server: Server;
  let base: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "om-course-docs-"));
    await saveConfig(ConfigSchema.parse({ models: { primary: "ollama/test" } }), home);
    store = new Store(statePath(home));
    server = createGateway({ token: TEST_TOKEN, home, store, fetchPage: web, streamer: { streamSimple: () => { throw new Error("no model is called"); } } });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
    store.close();
    await rm(home, { recursive: true, force: true });
  });
  const post = (path: string, body: unknown = {}) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  /** A course whose lessons read one textbook by its pages, and a lesson whose reading needs a sign-in. */
  async function approvedCourse() {
    const goal = store.createGoal({ kind: "course", statement: "Discrete mathematics", weeklyHours: 6, targetLevel: "working", mode: "relaxed", language: "en" });
    const lesson = (title: string, resources: string[], pages: string | null) => ({ title, ref: title, description: null, resources, pages });
    const outline = { groups: [{ title: "Week 1", lessons: [lesson("Propositions", ["https://course.test/book.pdf"], "1–2"), lesson("Induction", ["https://course.test/book.pdf"], "3"), lesson("Private notes", ["https://lms.test/notes"], null)] }] };
    const { plan } = await (await post(`/api/goals/${goal.slug}/plan/outline`, outline)).json();
    expect((await post(`/api/goals/${goal.slug}/plan/${plan.id}/approve`)).status).toBe(200);
    const { resources } = await (await fetch(`${base}/api/goals/${goal.slug}/course-resources`)).json();
    const concept = (title: string) => store.concepts(goal.id).find((c) => c.title === title)!;
    return { goal, resources: resources as { id: number; pages: string | null; status: string; documentId: number | null; sourceId: number | null }[], concept };
  }

  it("keeps a PDF's pages, figures and file once, and gives each lesson the pages its row names", async () => {
    const { goal, resources, concept } = await approvedCourse();
    expect(resources.map((r) => r.pages)).toEqual(["1–2", "3", null]);

    const first = await post(`/api/course-resources/${resources[0]!.id}/download`);
    expect(first.headers.get("content-type")).toBe("application/pdf");
    const kept = await (await post(`/api/course-resources/${resources[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: "https://course.test/book.pdf" })).json();
    expect(kept.resource.status).toBe("kept");
    expect(kept.resource.documentId).toBeGreaterThan(0);
    const figure = await post(`/api/course-resources/${resources[0]!.id}/figures`, { page: 1, caption: "Figure 1: a truth value", width: 1, height: 1, contentType: "image/png", data: PNG });
    expect(figure.status).toBe(200);
    // The file is the document's now, not waiting.
    expect((await readdir(courseDocsDir(home, goal.id))).filter((f) => f.endsWith(".pdf"))).toEqual([`d${kept.resource.documentId}.pdf`]);

    // The same book on the next row is not fetched again: its lesson reads it, at its own page.
    const second = await (await post(`/api/course-resources/${resources[1]!.id}/download`)).json();
    expect(second.resource).toMatchObject({ status: "kept", sourceId: kept.resource.sourceId, documentId: kept.resource.documentId });

    const props = courseDocumentsForConcept(store, concept("Propositions"))!;
    expect(props.prompt).toContain("pages 1–2, as the course's list gives them");
    expect(props.prompt).toContain("<<<page 1\nPropositions.");
    expect(props.prompt).toContain("<<<page 2\nTruth tables.");
    expect(props.prompt).not.toContain("Induction. A proof");
    expect(props.figures).toMatchObject([{ code: "F1", page: 1, from: "Propositions: book.pdf" }]);
    const induction = courseDocumentsForConcept(store, concept("Induction"), 3)!;
    expect(induction.prompt).toContain("<<<page 3\nInduction.");
    expect(induction.prompt).not.toContain("Truth tables");
    expect(induction.figures).toEqual([]);
    // Its pages stand for its text in the lesson: the source's start isn't given as well.
    const own = sourcesFor(store, concept("Induction").id);
    expect(own.sources).toMatchObject([{ locator: "page 3", excerpt: null }]);

    // Pages the PDF doesn't have (printed numbers, another reading's range): the lesson reads it all, not nothing.
    store.db.run("UPDATE source_concepts SET locator = 'pages 300–320' WHERE concept_id = ?", concept("Induction").id);
    const missing = courseDocumentsForConcept(store, concept("Induction"))!;
    expect(missing.prompt).not.toContain("as the course's list gives");
    expect(missing.prompt).toContain("<<<page 1\nPropositions.");
    expect(missing.prompt).toContain("<<<page 3\nInduction.");
  });

  it("serves a kept PDF to be shown as its pages, and tells the tutor the page on screen (GU1a)", async () => {
    const { goal, resources } = await approvedCourse();
    await post(`/api/course-resources/${resources[0]!.id}/download`);
    const kept = (await (await post(`/api/course-resources/${resources[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: "https://course.test/book.pdf" })).json()).resource;
    const pdf = await fetch(`${base}/api/library/${kept.sourceId}/pdf`);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await pdf.arrayBuffer())).toEqual(PDF);
    expect((await (await fetch(`${base}/api/library/${kept.sourceId}/snapshot`)).json()).snapshot.pdf).toBe(true);
    // A resource with no PDF kept has none to show.
    expect((await fetch(`${base}/api/library/${kept.sourceId + 1000}/pdf`)).status).toBe(404);

    const note = readingNote(store, goal.id, { sourceId: kept.sourceId, block: null, page: 2 }, "what is a truth table", [kept.sourceId]);
    expect(note).toContain("On their screen now (page 2 of the PDF):\n> Truth tables.");
  });

  it("keeps a PDF page bookmark and finds its first block in Text", async () => {
    const { resources } = await approvedCourse();
    const id = resources[0]!.id;
    await post(`/api/course-resources/${id}/download`);
    const { resource } = await (await post(`/api/course-resources/${id}/document`, {
      title: "Propositions", pages: [PAGES[0], PAGES[0], PAGES[2]], url: "https://course.test/book.pdf",
    })).json();
    const baseUrl = `${base}/api/library/${resource.sourceId}`;
    const pageBookmark = { page: 2, block: null, fraction: 0, words: "", before: "", after: "", url: "https://course.test/book.pdf" };
    const save = (body: unknown) => fetch(baseUrl + "/bookmark", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const put = await save(pageBookmark);
    expect(put.status).toBe(200);
    expect((await put.json()).bookmark).toMatchObject({ page: 2, block: 1 });
    expect((await (await fetch(baseUrl + "/snapshot")).json()).bookmark).toMatchObject({ page: 2, block: 1 });
    expect((await save({ ...pageBookmark, page: 4 })).status).toBe(400);
    expect((await save({ ...pageBookmark, page: -1 })).status).toBe(400);
    expect((await save({ ...pageBookmark, words: "A selection" })).status).toBe(400);
  });

  it("keeps a PDF the learner added for a row a download can't reach, and its files go with its source", async () => {
    const { goal, resources } = await approvedCourse();
    const locked = resources[2]!;
    await post(`/api/course-resources/${locked.id}/download`);
    const added = await post(`/api/course-resources/${locked.id}/file`, { data: Buffer.from(PDF).toString("base64") });
    expect(added.status).toBe(200);
    expect((await post(`/api/course-resources/${locked.id}/file`, { data: Buffer.from("not a pdf").toString("base64") })).status).toBe(400);
    const kept = (await (await post(`/api/course-resources/${locked.id}/document`, { title: "Private notes: notes.pdf", pages: PAGES.slice(0, 1), url: null })).json()).resource;
    expect(kept.status).toBe("kept");
    await post(`/api/course-resources/${locked.id}/figures`, { page: 1, caption: "", width: 1, height: 1, contentType: "image/png", data: PNG });
    const dir = courseDocsDir(home, goal.id);
    expect(existsSync(join(dir, `d${kept.documentId}.pdf`))).toBe(true);
    const figureFile = store.db.get<{ file: string }>("SELECT file FROM figures WHERE document_id = ?", kept.documentId)!.file;

    expect((await post(`/api/library/${kept.sourceId}/delete`)).status).toBe(200);
    expect(existsSync(join(dir, `d${kept.documentId}.pdf`))).toBe(false);
    expect(existsSync(join(home, "figures", figureFile))).toBe(false);
    expect(store.db.get("SELECT 1 FROM course_documents WHERE id = ?", kept.documentId)).toBeUndefined();
  });

  it("keeps a scan with its file, to be shown as its pages, and tells the tutor it can't read them (GU3a)", async () => {
    const { goal, resources, concept } = await approvedCourse();
    await post(`/api/course-resources/${resources[0]!.id}/download`);
    const scan = (await (await post(`/api/course-resources/${resources[0]!.id}/document`, { title: "Propositions: book.pdf", pages: ["", " "], url: "https://course.test/book.pdf" })).json()).resource;
    expect(scan.status).toBe("kept");
    expect(await readdir(courseDocsDir(home, goal.id))).toEqual([`d${scan.documentId}.pdf`]);
    // No text: its pages are its copy.
    const { snapshot } = await (await fetch(`${base}/api/library/${scan.sourceId}/snapshot`)).json();
    expect(snapshot).toMatchObject({ pdf: true, scan: true, blocks: [] });
    expect((await fetch(`${base}/api/library/${scan.sourceId}/pdf`)).status).toBe(200);
    const bookmarked = await fetch(`${base}/api/library/${scan.sourceId}/bookmark`, {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ page: 2, block: null, fraction: 0, words: "", before: "", after: "", url: "https://course.test/book.pdf" }),
    });
    expect(bookmarked.status).toBe(200);
    expect((await bookmarked.json()).bookmark).toMatchObject({ page: 2, block: null });
    // The library's page has it to read too.
    const { sources } = await (await fetch(`${base}/api/goals/${goal.slug}/library`)).json();
    expect(sources.find((s: { id: number }) => s.id === scan.sourceId).snapshot).toMatchObject({ words: 0 });
    expect(courseDocumentsForConcept(store, concept("Propositions"))).toBeNull();
    const note = readingNote(store, goal.id, { sourceId: scan.sourceId, block: null, page: 2 }, "what does it say", [scan.sourceId]);
    expect(note).toContain("at page 2. It is a scan");
    expect(note).toContain("you can't see them");
    // Seen as a picture (GU3b): read from it.
    const seen = readingNote(store, goal.id, { sourceId: scan.sourceId, block: null, page: 2 }, "what does it say", [scan.sourceId], true);
    expect(seen).toContain("a scan, at page 2. That page is attached as a picture");
    // Marked as a scan on its row, and its pages kept as pictures for its lesson (GU3c).
    expect(scan.scan).toBe(true);
    // The pages its lesson reads, still to draw.
    expect(scan.pictures).toEqual([1, 2]);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300)]).toString("base64");
    expect((await post(`/api/course-resources/${resources[0]!.id}/pictures`, { page: 2, data: jpeg })).status).toBe(200);
    expect((await post(`/api/course-resources/${resources[0]!.id}/pictures`, { page: 2, data: Buffer.from("no picture here".repeat(20)).toString("base64") })).status).toBe(400);
    expect(await readdir(courseDocsDir(home, goal.id))).toContain(`d${scan.documentId}-p2.jpg`);
    const listed = (await (await fetch(`${base}/api/goals/${goal.slug}/course-resources`)).json()).resources;
    expect(listed.find((r: { id: number }) => r.id === resources[0]!.id).pictures).toEqual([1]);
    expect((await post(`/api/library/${scan.sourceId}/delete`)).status).toBe(200);
    expect(await readdir(courseDocsDir(home, goal.id))).toEqual([]);
  });

  it("marks a scan it has no file of on its row", async () => {
    const { goal, resources } = await approvedCourse();
    const locked = resources[2]!;
    const scan = (await (await post(`/api/course-resources/${locked.id}/document`, { title: "Private notes: notes.pdf", pages: [""], url: null })).json()).resource;
    expect(scan.status).toBe("failed");
    expect(scan.problem).toMatch(/scan/);
    expect(existsSync(courseDocsDir(home, goal.id)) ? await readdir(courseDocsDir(home, goal.id)) : []).toEqual([]);
  });

  it("lets go of a downloaded PDF the page couldn't read", async () => {
    const { goal, resources } = await approvedCourse();
    await post(`/api/course-resources/${resources[0]!.id}/download`);
    expect(await readdir(courseDocsDir(home, goal.id))).toEqual([`r${resources[0]!.id}.pdf`]);
    expect((await (await post(`/api/course-resources/${resources[0]!.id}/failed`, { problem: "It has a password." })).json()).resource.status).toBe("failed");
    expect(await readdir(courseDocsDir(home, goal.id))).toEqual([]);
  });

  it("goes with its goal: the PDFs' folder too", async () => {
    const { goal, resources } = await approvedCourse();
    await post(`/api/course-resources/${resources[0]!.id}/download`);
    await post(`/api/course-resources/${resources[0]!.id}/document`, { title: "Propositions: book.pdf", pages: PAGES, url: null });
    expect(existsSync(courseDocsDir(home, goal.id))).toBe(true);
    expect((await fetch(`${base}/api/goals/${goal.slug}`, { method: "DELETE", headers: { "content-type": "application/json" } })).status).toBe(200);
    expect(existsSync(courseDocsDir(home, goal.id))).toBe(false);
  });
});
