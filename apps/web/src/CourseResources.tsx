import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { CourseResource } from "./api.ts";
import { COURSE_ACCEPT, FileTextError, readFileText } from "./fileText.ts";
import { base64 } from "./phone/encoding.ts";

/** Most of a resource's text read into its copy (the gateway's own limit). */
const MAX_TEXT = 600_000;
/** The largest PDF the gateway keeps as a file (goal/pdf.ts). */
const MAX_PDF_BYTES = 30 * 1024 * 1024;

/** How many links come from each site, the most first. */
function bySite(resources: readonly CourseResource[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of resources) if (r.site) counts.set(r.site, (counts.get(r.site) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

function statusLine(r: CourseResource): string {
  if (r.status === "kept") return r.documentId ? "Kept in your resources for this lesson, with its pages and any figures in it." : "Kept in your resources, for this lesson.";
  if (r.status === "failed") return r.problem ?? "It couldn't be kept.";
  if (r.chosen) return "Chosen with your CSV: read it with Download.";
  return r.kind === "file" ? "A file to add." : "Not downloaded yet.";
}

/**
 * A course's resources from its CSV (SC2a): the links its rows gave, listed by site before anything is fetched;
 * **Download** fetches each once (a PDF is read here, as a chosen file is), and each kept is a resource of its
 * lesson. One that needs a sign-in, or a file named instead of a link, waits for **Add the file**.
 */
export function CourseResources({ slug, onKept }: { slug: string; onKept: () => void }) {
  const [resources, setResources] = useState<CourseResource[] | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The lessons' list: open where something couldn't be kept, and then as the learner leaves it. */
  const [listOpen, setListOpen] = useState(false);

  useEffect(() => {
    api.listCourseResources(slug).then(
      (r) => {
        setResources(r.resources);
        setListOpen(r.resources.some((x) => x.status === "failed"));
      },
      () => setResources([]),
    );
  }, [slug]);

  if (!resources?.length) return null;
  const put = (r: CourseResource) => setResources((all) => all?.map((x) => (x.id === r.id ? r : x)) ?? null);
  // Links, and file names whose file was chosen with the CSV at Create (SC2c).
  const waiting = resources.filter((r) => r.status === "waiting" && (r.kind === "link" || r.chosen));
  const sites = bySite(waiting);
  const chosen = waiting.filter((r) => r.kind === "file").length;

  /**
   * A PDF kept for the lesson as a course document (SC2b): read here page by page with its figures, as a goal's
   * course document is; a scan (no text) is said to be one. `added`: the learner chose it, so the file is sent too
   * (a downloaded one is kept by the gateway already). Says how many figures couldn't be kept.
   */
  async function keepPdf(r: CourseResource, pdf: File, url: string | null, added = false): Promise<string | null> {
    const bytes = await pdf.arrayBuffer();
    const { readCourseDocument } = await import("./pdfFigures.ts");
    // (pdf.js takes the bytes it is given: a copy is read, and the file sent whole.)
    const doc = await readCourseDocument(bytes.slice(0), (page, pages) => setProgress(`Reading ${pdf.name}: page ${page} of ${pages}…`));
    // Over the gateway's 30 MB its pages are still kept, without the file.
    if (added && bytes.byteLength <= MAX_PDF_BYTES) await api.addCourseFile(r.id, base64(new Uint8Array(bytes)));
    const kept = (await api.keepCourseDocument(r.id, { title: `${r.lesson}: ${pdf.name}`.slice(0, 300), pages: doc.pages, url })).resource;
    put(kept);
    if (kept.status !== "kept" || !kept.documentId) return null;
    // A scan's pages are drawn once its rows are read again (GU3c): each lesson reading it, its own pages.
    if (kept.scan) return null;
    let lost = 0;
    for (const [i, figure] of doc.figures.entries()) {
      setProgress(`Keeping the figures of ${pdf.name}: ${i + 1} of ${doc.figures.length}…`);
      await api.addCourseFigure(r.id, figure).catch(() => lost++);
    }
    return lost ? `${r.lesson}: ${lost} of the ${doc.figures.length} figures of ${pdf.name} couldn't be kept.` : null;
  }

  /**
   * A scan's pages kept as pictures (GU3c), for its lessons to be written from: of each kept scan, the pages each lesson
   * reading it reads that have none yet, as the gateway says; drawn here from its PDF. Says how many couldn't be.
   */
  async function drawScans(list: CourseResource[]): Promise<string | null> {
    // By scan, so each PDF is held only while its rows are drawn.
    const rows = list.filter((r) => r.status === "kept" && r.scan && r.sourceId !== null && r.pictures?.length).sort((a, b) => a.sourceId! - b.sourceId!);
    if (!rows.length) return null;
    const { drawPages } = await import("./pdfFigures.ts");
    const pdfs = new Map<number, ArrayBuffer>();
    let lost = 0;
    let all = 0;
    for (const [i, r] of rows.entries()) {
      if (i > 0 && rows[i - 1]!.sourceId !== r.sourceId) pdfs.clear();
      const pages = r.pictures!;
      all += pages.length;
      try {
        if (!pdfs.has(r.sourceId!)) {
          const res = await fetch(api.pdfUrl(r.sourceId!));
          if (!res.ok) throw new Error("Its PDF couldn't be read.");
          pdfs.set(r.sourceId!, await res.arrayBuffer());
        }
        const drawn = await drawPages(pdfs.get(r.sourceId!)!.slice(0), pages, (i, of) => setProgress(`Drawing the pages of ${r.lesson}'s scan: ${i} of ${of}…`));
        lost += pages.length - drawn.length;
        for (const p of drawn) await api.addScanPicture(r.id, p).catch(() => lost++);
      } catch {
        lost += pages.length;
      }
    }
    const fresh = await api.listCourseResources(slug).then((x) => x.resources, () => null);
    if (fresh) setResources(fresh);
    return lost ? `${lost} of the ${all} pages of your scans couldn't be kept as pictures for their lessons.` : null;
  }

  /** Draw what scans still need, after rows were kept; anything that went wrong is said. */
  async function afterKept() {
    const list = await api.listCourseResources(slug).then((x) => x.resources, () => null);
    if (!list) return;
    setResources(list);
    const note = await drawScans(list);
    if (note) setError(note);
  }

  async function downloadAll() {
    setError(null);
    for (const [i, r] of waiting.entries()) {
      setProgress(`${r.kind === "file" ? "Reading" : "Downloading"} ${i + 1} of ${waiting.length}: ${r.lesson}…`);
      try {
        const got = await api.downloadCourseResource(r.id);
        if ("resource" in got) put(got.resource);
        else {
          try {
            const note = await keepPdf(r, got.pdf, got.url);
            if (note) setError(note);
          } catch (err) {
            // Its PDF came but can't be read here (a password, a broken file): said on its row, with Add the file.
            put((await api.failCourseResource(r.id, `${(err as Error).message} Add the file's text another way.`.slice(0, 300))).resource);
          }
        }
      } catch (err) {
        setError(`${r.lesson}: ${(err as Error).message}`);
      }
    }
    await afterKept();
    setProgress(null);
    setListOpen(true);
    onKept();
  }

  /** The file the learner added for a row: a PDF kept page by page with its figures (SC2b), any other its text. */
  async function addFile(r: CourseResource, file: File) {
    setError(null);
    try {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        const note = await keepPdf(r, file, null, true);
        if (note) setError(note);
      } else {
        const read = await readFileText(file, MAX_TEXT);
        put((await api.keepCourseText(r.id, { title: `${r.lesson}: ${file.name.replace(/\.[^.]+$/, "")}`.slice(0, 300), text: read.text, url: null })).resource);
      }
      // The same file named on other rows is theirs too now; a scan's pages are drawn for each (GU3c).
      await afterKept();
      onKept();
    } catch (err) {
      setError(`${r.lesson}: ${err instanceof FileTextError ? err.message : (err as Error).message || "That file couldn't be read."}`);
    } finally {
      setProgress(null);
    }
  }

  const kept = resources.filter((r) => r.status === "kept").length;
  return (
    <section className="panel course-resources">
      <h2>Your course's resources</h2>
      <p className="muted">
        From your CSV: {resources.length} for {new Set(resources.map((r) => r.conceptId)).size} lessons
        {kept ? `, ${kept} kept in your resources` : ""}. Each is fetched once, from the site it names; nothing about you is sent.
      </p>
      {waiting.length > 0 && (
        <div className="course-resources-download">
          <p>
            {waiting.length > chosen && `${waiting.length - chosen} link${waiting.length - chosen === 1 ? "" : "s"} to download, from ${sites.map(([site, n]) => `${site} (${n})`).join(", ")}${chosen ? "; and " : "."}`}
            {chosen > 0 && `${chosen} from the files you chose with the CSV, to read.`}
          </p>
          <button type="button" className="btn" disabled={!!progress} onClick={() => void downloadAll()}>
            {progress ? "Downloading…" : `Download ${waiting.length}`}
          </button>
        </div>
      )}
      {progress && <p className="hint" role="status">{progress}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      <details open={listOpen} onToggle={(e) => setListOpen(e.currentTarget.open)}>
        <summary>Each lesson's</summary>
        <ul className="course-resources-list">
          {resources.map((r) => (
            <li key={r.id} className={`course-resource ${r.status}`}>
              <strong>{r.lesson}</strong>{" "}
              {r.pages && <span className="hint">{/–/.test(r.pages) ? `pages ${r.pages}` : `page ${r.pages}`}</span>}{" "}
              <span className="muted course-resource-address" title={r.address}>{r.address}</span>
              <span className={r.status === "failed" ? "error-text" : "hint"}>{statusLine(r)}</span>
              {r.status === "kept" && r.scan && !!r.pictures?.length && (
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={!!progress}
                  onClick={() => {
                    setError(null);
                    void drawScans([r])
                      .then((note) => note && setError(note))
                      .finally(() => setProgress(null));
                  }}
                >
                  Keep its pages as pictures
                </button>
              )}
              {r.status !== "kept" && (r.status === "failed" || r.kind === "file") && (
                <label className={`btn ghost small file-pick ${progress ? "disabled" : ""}`}>
                  <input
                    type="file"
                    accept={COURSE_ACCEPT}
                    disabled={!!progress}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void addFile(r, file);
                    }}
                  />
                  Add the file
                </label>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
