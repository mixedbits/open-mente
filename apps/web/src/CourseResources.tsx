import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { CourseResource } from "./api.ts";
import { downloadResource, drawScans, keepPdf, toDownload, useFetchingReadings, type ResourceTold } from "./courseDownload.ts";
import { COURSE_ACCEPT, FileTextError, readFileText } from "./fileText.ts";

/** Most of a resource's text read into its copy (the gateway's own limit). */
const MAX_TEXT = 600_000;

/** How many links come from each site, the most first. */
function bySite(resources: readonly CourseResource[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of resources) if (r.site) counts.set(r.site, (counts.get(r.site) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

function statusLine(r: CourseResource): string {
  if (r.status === "kept") return r.documentId ? "Kept in your resources for this lesson, with its pages and any figures in it." : "Kept in your resources, for this lesson.";
  if (r.status === "failed") return r.problem ?? "It couldn't be kept.";
  if (r.chosen) return "Chosen with your CSV: read when you build its lesson.";
  return r.kind === "file" ? "A file to add." : "Downloaded when you build its lesson.";
}

/**
 * A course's resources from its CSV (SC2a): the links its rows gave, listed by site before anything is fetched;
 * a lesson's are fetched as it is built (GU4), and **Download all** fetches the rest at once (a PDF is read here, as a
 * chosen file is). Each kept is a resource of its lesson. One that needs a sign-in, or a file named instead of a link, waits for **Add the file**.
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

  // A lesson being built had its readings downloaded (GU4): the list, and the goal's resources, as they are now.
  const lessons = useFetchingReadings().size;
  const had = useRef(lessons);
  useEffect(() => {
    if (lessons < had.current) {
      void api.listCourseResources(slug).then((r) => setResources(r.resources), () => {});
      onKept();
    }
    had.current = lessons;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessons]);

  if (!resources?.length) return null;
  const put = (r: CourseResource) => setResources((all) => all?.map((x) => (x.id === r.id ? r : x)) ?? null);
  // Links, and file names whose file was chosen with the CSV at Create (SC2c).
  const waiting = resources.filter(toDownload);
  const sites = bySite(waiting);
  const chosen = waiting.filter((r) => r.kind === "file").length;

  const told: ResourceTold = { progress: setProgress, row: put };
  /** Scans' pages drawn, and the rows read again. Says how many couldn't be. */
  async function draw(list: CourseResource[]): Promise<string | null> {
    const note = await drawScans(list, told);
    if (note === undefined) return null;
    const fresh = await api.listCourseResources(slug).then((x) => x.resources, () => null);
    if (fresh) setResources(fresh);
    return note;
  }

  /** Draw what scans still need, after rows were kept; anything that went wrong is said. */
  async function afterKept() {
    const list = await api.listCourseResources(slug).then((x) => x.resources, () => null);
    if (!list) return;
    setResources(list);
    const note = await draw(list);
    if (note) setError(note);
  }

  async function downloadAll() {
    setError(null);
    for (const [i, r] of waiting.entries()) {
      setProgress(`${r.kind === "file" ? "Reading" : "Downloading"} ${i + 1} of ${waiting.length}: ${r.lesson}…`);
      try {
        const note = await downloadResource(r, told);
        if (note) setError(note);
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
        const note = await keepPdf(r, file, null, told, true);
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
            {chosen > 0 && `${chosen} from the files you chose with the CSV, to read.`}{" "}
            Each lesson's are read when you build or start it; or have them all now.
          </p>
          <button type="button" className="btn" disabled={!!progress} onClick={() => void downloadAll()}>
            {progress ? "Downloading…" : `Download all ${waiting.length} now`}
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
                    void draw([r])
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
