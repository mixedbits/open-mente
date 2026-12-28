import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGateway, listen } from "../server.ts";
import { statePath } from "../state/db.ts";
import { Store } from "../state/store.ts";
import { addSource, getSource, updateSource } from "./library.ts";
import { addFromLink, extractArticle, fetchImages, fetchPage, getSnapshot, pasteSnapshot, quoteInSnapshot, readArticle, ReaderError, snapshotImage, type Fetch } from "./reader.ts";
import { TEST_TOKEN } from "../../scripts/test-token.ts";

const para = (n: number) => `Paragraph ${n}: the eigenvalues of a symmetric matrix are real, and its eigenvectors can be chosen orthogonal, which is why the spectral theorem matters so much in practice.`;
const PAGE = `<!doctype html><html><head><title>Why symmetric matrices are nice | Example Blog</title>
<meta property="og:site_name" content="Example Blog"><meta name="author" content="Ada Writer">
<meta property="article:published_time" content="2025-03-04T10:00:00Z"></head>
<body><nav><a href="/">Home</a><a href="/about">About</a></nav>
<article><h1>Why symmetric matrices are nice</h1>
<p>${para(1)}</p><h2>The key fact</h2><p>${para(2)} It’s “well-known”.</p>
<ul><li>Real eigenvalues</li><li>Orthogonal eigenvectors</li></ul>
<blockquote><p>${para(3)}</p></blockquote>
<pre><code>np.linalg.eigh(A)\n  # symmetric only</code></pre>
<script>alert("x")</script><p onclick="steal()">${para(4)} <img src=x onerror="steal()"></p>
<p>${para(5)}</p><p>${para(6)}</p></article>
<footer>Subscribe to our newsletter</footer></body></html>`;

const serves = (body: string, init: { status?: number; type?: string } = {}): Fetch => async () => new Response(body, { status: init.status ?? 200, headers: { "content-type": init.type ?? "text/html; charset=utf-8" } });

let home: string;
let store: Store;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "om-reader-"));
  store = new Store(statePath(home));
});
afterEach(async () => {
  store.close();
  await rm(home, { recursive: true, force: true });
});
const goal = () => store.createGoal({ kind: "competence", statement: "Learn linear algebra", weeklyHours: 3, targetLevel: "working", mode: "relaxed", language: "en" });

describe("the reader (RD1)", () => {
  it("reads an article out of a page as plain blocks, with who published it; nothing from the page's markup survives", () => {
    const a = extractArticle(PAGE, "https://www.example.org/posts/symmetric");
    expect(a).toMatchObject({ title: expect.stringContaining("Why symmetric matrices are nice"), byline: "Ada Writer", site: "Example Blog", published: "2025-03-04T10:00:00Z" });
    // The image in the middle of a sentence is part of the sentence, not a figure, and isn't fetched.
    expect(a.blocks.map((b) => b.type)).toEqual(["paragraph", "heading", "paragraph", "item", "item", "quote", "code", "paragraph", "paragraph", "paragraph"]);
    expect(a.blocks.find((b) => b.type === "code")!.text).toBe("np.linalg.eigh(A)\n  # symmetric only");
    const all = JSON.stringify(a.blocks);
    expect(all).not.toMatch(/alert|onclick|onerror|<p|Subscribe|About/);
  });

  it("keeps every piece of text once, in order, whatever the page's nesting", () => {
    const filler = [1, 2, 3].map((n) => `<p>${para(n)}</p>`).join("");
    const page = (inner: string) => `<html><head><title>T</title></head><body><article><h1>T</h1>${filler}${inner}${filler}</article></body></html>`;
    const texts = (inner: string) => extractArticle(page(inner), "https://x.test/a").blocks.slice(3, -3);
    // Wrappers that aren't block tags, and text next to nested blocks.
    expect(texts("<div><main><span><p>One here.</p><p>Two here.</p></span></main></div>").map((b) => b.text)).toEqual(["One here.", "Two here."]);
    expect(texts("<ul><li>Parent text<ul><li>child a</li></ul></li><li><strong>Term</strong>: explained</li></ul>")).toEqual([
      { type: "item", text: "Parent text" },
      { type: "item", text: "child a" },
      { type: "item", text: "Term: explained" },
    ]);
    expect(texts("<blockquote>Bare quote with <em>emphasis</em> and more.<br>Second line <cite>Author</cite></blockquote>")).toEqual([{ type: "quote", text: "Bare quote with emphasis and more. Second line Author" }]);
    // Code and captions inside figures; a table as Markdown; line breaks keep words apart.
    expect(texts('<figure class="highlight"><pre><code>x = 1\n  y = 2</code></pre><figcaption>Listing 1</figcaption></figure>')).toEqual([
      { type: "code", text: "x = 1\n  y = 2" },
      { type: "paragraph", text: "Listing 1" },
    ]);
    expect(texts("<table><thead><tr><th>Name</th><th>Age</th></tr></thead><tbody><tr><td>Bob</td><td>12</td></tr></tbody></table>").map((b) => b.text)).toEqual(["| Name | Age |\n|---|---|\n| Bob | 12 |"]);
    expect(texts("<p>Line one<br>Line two</p>").map((b) => b.text)).toEqual(["Line one Line two"]);
    expect(texts("<dl><dt>Term1</dt><dd>Def one</dd></dl>").map((b) => b.text)).toEqual(["Term1", "Def one"]);
  });

  it("keeps a paper's formulas as TeX and saves its figures with the copy (RS0)", async () => {
    const m = (tex: string, display = "inline") => `<math alttext="${tex}" display="${display}"><semantics><mi>x</mi><mo>+</mo><mn>1</mn><annotation encoding="application/x-tex">${tex}</annotation></semantics></math>`;
    const paper = `<html><head><title>A paper</title></head><body><article><h1>A paper</h1><p>${para(1)}</p>
      <h2>3.1 Scaling by ${m("\\sqrt{d_k}")}</h2>
      <p>Keys have dimension ${m("d_k")}, which costs $5 to say. ${para(2)}</p>
      <table class="ltx_equation"><tbody><tr><td></td><td>${m("\\mathrm{softmax}(\\frac{QK^T}{\\sqrt{d_k}})V", "block")}</td><td></td><td>(1)</td></tr></tbody></table>
      <figure><img src="figs/model.png" alt="Refer to caption"><figcaption>Figure 1: The model.</figcaption></figure>
      <figure><img src="/gone.png" alt=""><figcaption>Figure 2: Missing.</figcaption></figure>
      <p><img src="data:image/png;base64,AAAA" alt="inline data"> ${para(3)}</p><p>${para(4)}</p><p>${para(5)}</p></article></body></html>`;
    const a = extractArticle(paper, "https://papers.test/html/1234v1");
    const text = (t: string) => a.blocks.find((b) => b.text.includes(t))!;
    expect(a.blocks.find((b) => b.type === "heading")).toEqual({ type: "heading", text: "3.1 Scaling by $\\sqrt{d_k}$", math: true });
    // The formula once, as TeX; a dollar sign that was in the text is plain text in a block without `math`... or escaped beside one.
    expect(text("Keys have dimension")).toMatchObject({ math: true, text: expect.stringContaining("dimension $d_k$, which costs \\$5 to say.") });
    expect(text("softmax")).toEqual({ type: "paragraph", math: true, text: "$$\\mathrm{softmax}(\\frac{QK^T}{\\sqrt{d_k}})V$$ | (1)" });
    expect(text("Paragraph 1").math).toBeUndefined();
    expect(extractArticle(paper.replace("Paragraph 5", "It cost $5; Paragraph 5"), "https://papers.test/html/1234v1").blocks.find((x) => x.text.includes("It cost"))!.text).toContain("It cost $5; Paragraph 5");
    expect(a.blocks.filter((b) => b.type === "figure").map((b) => b.src)).toEqual(["https://papers.test/html/figs/model.png", "https://papers.test/gone.png"]);

    const png = new Uint8Array(900).fill(7);
    const asked: string[] = [];
    const net: Fetch = async (url) => {
      asked.push(url);
      if (url.endsWith("1234v1")) return new Response(paper, { headers: { "content-type": "text/html" } });
      if (url.endsWith("model.png")) return new Response(png, { headers: { "content-type": "image/png" } });
      return new Response("nope", { status: 404 });
    };
    const g = goal();
    const { source, snapshot } = await addFromLink(store, g.id, "https://papers.test/html/1234v1", net);
    const figures = snapshot.blocks.filter((b) => b.type === "figure");
    // The figure that was fetched is saved with the copy; the one that wasn't leaves only its caption. No web address is kept.
    expect(figures).toEqual([{ type: "figure", text: "", image: 0 }]);
    expect(JSON.stringify(snapshot.blocks)).not.toContain("papers.test");
    expect(snapshot.blocks.map((b) => b.text)).toContain("Figure 2: Missing.");
    expect(snapshotImage(store, source.id, 0)).toMatchObject({ type: "image/png" });
    expect(snapshotImage(store, source.id, 0)!.data.length).toBe(900);
    expect(snapshotImage(store, source.id, 1)).toBeNull();
    // A highlight that includes a formula is its TeX, and is found in the copy.
    expect(quoteInSnapshot(snapshot, "Keys have dimension $d_k$, which costs")).toBe(true);
    // Bars that are the text's or a formula's own are left alone; an inline image stays in its sentence; a
    // TeX comment doesn't swallow the rest; a dollar in TeX doesn't end the formula.
    const odd = extractArticle(
      paper.replace("Paragraph 5", `Norms ${m("||x||_2")} and <code>a || b</code> are fine <img src="/e.svg" alt="🙂" class="emoji"> here ${m("a=%\nb+c")} and ${m("\\text{cost} \\$5")}; Paragraph 5`),
      "https://papers.test/html/1234v1",
    );
    const line = odd.blocks.find((x) => x.text.includes("Norms"))!;
    expect(line.text).toContain("Norms $||x||_2$ and a || b are fine 🙂 here $a= b+c$ and $\\text{cost} \\$5$; Paragraph 5");
    expect(odd.blocks.filter((x) => x.type === "figure")).toHaveLength(2);

    // However many images a page has, a bounded number is tried; the same one is fetched once; one on this
    // computer's network is left alone unless the page itself is there.
    const many = { type: "figure" as const, text: "" };
    const tried: string[] = [];
    const counting: Fetch = async (url) => {
      tried.push(url);
      return new Response("nope", { status: 404 });
    };
    await fetchImages([...Array.from({ length: 300 }, (_, i) => ({ ...many, src: `https://cdn.test/${i}.png` })), { ...many, src: "https://cdn.test/0.png" }], "https://papers.test/a", counting);
    expect(tried).toHaveLength(40);
    tried.length = 0;
    const local = await fetchImages([{ ...many, src: "http://127.0.0.1:8080/admin.png" }, { ...many, src: "http://192.168.1.1/x.png" }, { ...many, text: "kept", src: "http://localhost/y.png" }], "https://papers.test/a", counting);
    expect(tried).toEqual([]);
    // A picture the copy can't show leaves its description out (PI1): kept apart, as text left out.
    expect(local.blocks).toEqual([]);
    expect(local.leftOut).toEqual(["kept"]);
    await fetchImages([{ ...many, src: "http://127.0.0.1:8080/fig.png" }], "http://127.0.0.1:8080/article", counting);
    expect(tried).toEqual(["http://127.0.0.1:8080/fig.png"]);

    // Saving again replaces the images.
    await addFromLink(store, g.id, "https://papers.test/html/1234v1", net);
    expect(store.db.all("SELECT seq FROM snapshot_images WHERE source_id = ?", source.id)).toHaveLength(1);
  });

  it("keeps a figure put in with <object>, as arXiv's drawings are", () => {
    const figure = '<figure><object type="image/svg+xml" data="/fig3.svg" width="300"></object><figcaption>Figure 3: attention.</figcaption></figure>';
    const a = extractArticle(PAGE.replace("<h2>The key fact</h2>", `${figure}<h2>The key fact</h2>`), "https://www.example.org/posts/symmetric");
    expect(a.blocks).toContainEqual({ type: "figure", text: "", src: "https://www.example.org/fig3.svg" });
  });

  it("reads a page in the encoding it names for itself, and stops at the size limit however much is sent", async () => {
    const latin = Buffer.from(`<html><head><meta charset="windows-1252"><title>Café</title></head><body><p>café</p></body></html>`, "latin1");
    const html = await fetchPage("https://x.test/a", async () => new Response(latin, { headers: { "content-type": "text/html" } }));
    expect(html).toContain("café");
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += 1;
        c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    await expect(fetchPage("https://x.test/big", async () => new Response(endless, { headers: { "content-type": "text/html" } }))).rejects.toThrow(/too large/);
    expect(sent).toBeLessThan(12);
    await expect(fetchPage("https://x.test/a", serves("")).then((h) => extractArticle(h, "https://x.test/a"))).rejects.toThrow(/paste its text/);
  });

  it("reads a standalone SVG diagram as its visible labels, in page order, when there is no article", () => {
    const labels = ["One commit, one log, four views", "synchronous write ends at the record", "orders DB: system of record, sync durable write, outbox row inside the same transaction", "outbox / CDC log: one arrow in per commit, ordered stream out, relay retries to delivery, idempotent consumers", "status cache: invalidate key, fresh in seconds", "search index: consume event, tens of seconds", "monthly report: batch, next period", "recommender: retrain, next cycle", "dashed replay path rebuilds any dropped view from the log"];
    const svg = `<svg role="img" aria-label="Record derived views"><defs><text>Not shown definition</text></defs><symbol><text>Not shown symbol</text></symbol>${labels.map((t, i) => `<text x="10" y="${i * 10}">${t}${i === 0 ? "<script>alert(1)</script>" : ""}</text>`).join("")}<script>alert(1)</script></svg>`;
    const html = `<html><head><title>Record derived views — Study Lab</title><meta property="og:site_name" content="Study Lab"></head><body><p>Before the diagram.</p><div class="stage">${svg}</div><p>After the diagram.</p></body></html>`;
    const a = extractArticle(html, "https://study.test/diagram.html");
    expect(a.title).toBe("Record derived views — Study Lab");
    expect(a.site).toBe("Study Lab");
    expect(a.blocks.map((b) => b.text)).toEqual(["Before the diagram.", ...labels, "After the diagram."]);
    expect(a.blocks.every((b) => b.type === "paragraph")).toBe(true);
    expect(a.blocks.map((b) => b.text).join(" ")).not.toMatch(/Not shown|alert/);
  });

  it("uses an SVG aria-label when the diagram has no text nodes, and still refuses empty pages", () => {
    const label = "A diagram showing a record written once and four derived views: cache, search, report and recommendations follow the log.";
    const html = `<html><body><svg role="img" aria-label="${label}"></svg></body></html>`;
    expect(extractArticle(html, "https://study.test/a.svg").blocks).toEqual([{ type: "paragraph", text: label }]);
    expect(() => extractArticle("<html><body><svg><script>alert(1)</script></svg></body></html>", "https://study.test/")).toThrow(/paste its text/);
  });

  it("says what to do when there is no article, a sign-in wall, a PDF, or something that isn't a link", async () => {
    expect(() => extractArticle("<html><body><div id=app></div></body></html>", "https://x.test/")).toThrow(/paste its text/);
    await expect(fetchPage("ftp://x.test/a", serves(""))).rejects.toThrow(/http/);
    await expect(fetchPage("not a link", serves(""))).rejects.toThrow(ReaderError);
    await expect(fetchPage("https://x.test/a", serves("", { status: 403 }))).rejects.toThrow(/sign-in/);
    await expect(fetchPage("https://x.test/a.pdf", serves("%PDF", { type: "application/pdf" }))).rejects.toThrow(/PDF/);
    await expect(fetchPage("https://x.test/a", async () => Promise.reject(new Error("down")))).rejects.toThrow(/couldn't be downloaded/);
  });

  it("saves a link as a resource with its snapshot; the same link again refreshes it; quotes are checked against it by code", async () => {
    const g = goal();
    const url = "https://www.example.org/posts/symmetric";
    const first = await addFromLink(store, g.id, url, serves(PAGE), new Date("2026-12-02T10:00:00Z"));
    expect(first.source).toMatchObject({ kind: "site", url, status: "active" });
    expect(first.snapshot).toMatchObject({ via: "link", site: "Example Blog", retrievedAt: "2026-12-02T10:00:00.000Z" });
    expect(first.snapshot.words).toBeGreaterThan(150);
    // What facts are checked against (N1b) is the snapshot's text.
    expect(first.source.excerpt).toContain("Paragraph 1: the eigenvalues");

    const again = await addFromLink(store, g.id, url, serves(PAGE.replace("Paragraph 1:", "Paragraph one:")), new Date("2026-12-03T10:00:00Z"));
    expect(again.source.id).toBe(first.source.id);
    expect(again.snapshot.retrievedAt).toBe("2026-12-03T10:00:00.000Z");
    expect(getSource(store, first.source.id).excerpt).toContain("Paragraph one:");

    // The same page by another spelling of its link is the same resource; a suggestion saved this way is kept.
    const third = await addFromLink(store, g.id, "https://example.org/posts/symmetric/?utm_source=x#top", serves(PAGE));
    expect(third.source.id).toBe(first.source.id);
    const suggested = addSource(store, g.id, { kind: "site", title: "A suggestion", url: "https://example.org/other", concepts: [] }, "suggested");
    expect((await addFromLink(store, g.id, "https://example.org/other", serves(PAGE))).source).toMatchObject({ id: suggested.id, status: "active" });
    // A different link is a different page: the downloaded copy goes.
    updateSource(store, suggested.id, { kind: "site", title: "A suggestion", url: "https://example.org/moved", concepts: [] });
    expect(getSnapshot(store, suggested.id)).toBeNull();

    const snap = getSnapshot(store, first.source.id)!;
    // Spacing, line breaks, hyphenation and quote marks don't matter; words do.
    expect(quoteInSnapshot(snap, 'the  eigenvalues of a symmetric\nmatrix are real')).toBe(true);
    expect(quoteInSnapshot(snap, "It's \"well-known\".")).toBe(true);
    expect(quoteInSnapshot(snap, "the eigenvalues of a symmetric matrix are complex")).toBe(false);
  });

  it("keeps a passage the learner pasted themselves when a snapshot is saved; pasted text can be the snapshot", () => {
    const g = goal();
    const own = addSource(store, g.id, { kind: "text", title: "My book", excerpt: "My own pasted passage about determinants, long enough to be used.", concepts: [] });
    const text = Array.from({ length: 4 }, (_, i) => para(i + 1)).join("\n\n");
    const snap = pasteSnapshot(store, own.id, text);
    expect(snap).toMatchObject({ via: "paste", title: "My book", site: null });
    expect(snap.blocks).toHaveLength(4);
    expect(getSource(store, own.id).excerpt).toContain("My own pasted passage");
  });
});

describe("a page read apart from the gateway, in its time (PI7)", () => {
  it("reads a page as it did before", async () => {
    expect(await readArticle(PAGE, "https://example.test/a")).toEqual(extractArticle(PAGE, "https://example.test/a"));
  });

  it("stops a page that would hold the reader up, with a plain message, and the gateway answers meanwhile", async () => {
    // 6 MB of links: within the limits on parts, and 19 s of work for the reader.
    const part = "<a href=/x>lorem ipsum</a> ";
    const slow = `<!doctype html><html><body><article>${part.repeat(6_000_000 / part.length)}</article></body></html>`;
    let ticks = 0;
    const clock = setInterval(() => ticks++, 50);
    const start = Date.now();
    await expect(readArticle(slow, "https://example.test/a", 1500)).rejects.toThrow(/too complex to read here.*paste its text/);
    clearInterval(clock);
    expect(Date.now() - start).toBeLessThan(4000);
    expect(ticks).toBeGreaterThan(10);
  });

  it("gives the reader's own message for a page with no article", async () => {
    await expect(readArticle("<p>Sign in</p>", "https://example.test/a")).rejects.toThrow(/no readable article/);
  });
});

describe("the reader over HTTP", () => {
  let server: Server;
  let base: string;
  const json = { "content-type": "application/json" };
  beforeEach(async () => {
    server = createGateway({ token: TEST_TOKEN, home, store, streamer: { streamSimple: () => (async function* () {})() }, fetchPage: serves(PAGE) });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  });
  afterEach(async () => {
    await new Promise((r) => server.close(r));
  });

  it("moves one bookmark per source, keeps it across copy refreshes and drops it on clear, address change or removal", async () => {
    const url = "https://example.org/material";
    const g = goal();
    const input = { kind: "site" as const, title: "Reading", url };
    const source = addSource(store, g.id, { ...input, concepts: [] });
    const id = source.id;
    const endpoint = `${base}/api/library/${id}`;
    const read = async () => (await (await fetch(endpoint + "/snapshot")).json()).bookmark;
    const mark = { url, block: 1, fraction: 0.5, words: "matrix", before: "", after: "", page: null };
    const put = (fields = {}) => fetch(endpoint + "/bookmark", { method: "PUT", headers: json, body: JSON.stringify({ ...mark, ...fields }) });
    const save = () => pasteSnapshot(store, id, [para(1), para(2), para(3)].join("\n\n"));
    save();
    expect(await read()).toBeNull();
    expect((await put()).status).toBe(200);
    expect(await read()).toMatchObject({ block: 1, fraction: 0.5 });
    expect((await put({ block: 0, words: "x".repeat(4000) })).status).toBe(200);
    for (const fields of [{ fraction: 1.1 }, { words: "x".repeat(4001) }, { before: "y".repeat(49) }, { block: -1 }]) {
      expect((await put(fields)).status).toBe(400);
    }
    save();
    expect((await read()).block).toBe(0);
    expect(getSnapshot(store, id)).not.toHaveProperty("bookmark");
    expect((await fetch(endpoint + "/bookmark", { method: "DELETE", headers: json, body: "{}" })).status).toBe(200);
    expect(await read()).toBeNull();
    await put();
    updateSource(store, id, { ...input, url: null, concepts: [] });
    expect(await read()).toBeNull();
    expect((await put()).status).toBe(409);
    expect((await put({ url: null })).status).toBe(200);
    await fetch(endpoint + "/delete", { method: "POST", headers: json, body: "{}" });
    expect(store.db.get("SELECT 1 FROM source_bookmarks WHERE source_id = ?", id)).toBeFalsy();
  });

  it("adds from a link, lists it with its copy, serves the copy, and only keeps highlights that are in it", async () => {
    const g = goal();
    const added = await fetch(`${base}/api/goals/${g.slug}/library/link`, { method: "POST", headers: json, body: JSON.stringify({ url: "https://www.example.org/posts/symmetric" }) });
    expect(added.status).toBe(201);
    const { saved, sources } = await added.json();
    expect(saved).toMatchObject({ site: "Example Blog" });
    expect(sources[0].snapshot).toMatchObject({ via: "link", words: saved.words });

    const read = await (await fetch(`${base}/api/library/${saved.sourceId}/snapshot`)).json();
    expect(read.source).toMatchObject({ id: saved.sourceId, goalSlug: g.slug });
    expect(read.snapshot.blocks.length).toBeGreaterThan(5);

    const { notebook } = await (await fetch(`${base}/api/goals/${g.slug}/notebook`)).json();
    const card = (quote: string) => fetch(`${base}/api/notebooks/${notebook.id}/notes`, { method: "POST", headers: json, body: JSON.stringify({ quote, origin: { kind: "resource", label: "Why symmetric matrices are nice", resourceId: saved.sourceId } }) });
    expect((await card("its eigenvectors can be chosen orthogonal")).status).toBe(201);
    const bad = await card("its eigenvectors are always parallel");
    expect(bad.status).toBe(400);
    expect((await bad.json()).message).toContain("isn't in the saved copy");

    // A page that can't be read says so, and nothing is added.
    const pasted = await fetch(`${base}/api/library/${saved.sourceId}/snapshot`, { method: "POST", headers: json, body: JSON.stringify({ text: Array.from({ length: 3 }, (_, i) => para(i + 7)).join("\n\n") }) });
    expect((await pasted.json()).sources[0].snapshot.via).toBe("paste");
    expect((await fetch(`${base}/api/library/999/snapshot`)).status).toBe(404);
    expect((await fetch(`${base}/api/library/${saved.sourceId}/snapshot/image/0`)).status).toBe(404);
  });
});
