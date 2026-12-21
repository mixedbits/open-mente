import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { CourseResource } from "./api.ts";
import { FileTextButton } from "./FileTextButton.tsx";
import { readFileText } from "./fileText.ts";

/** Most of a resource's text read into its copy (the gateway's own limit). */
const MAX_TEXT = 600_000;

/** How many links come from each site, the most first. */
function bySite(resources: readonly CourseResource[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of resources) if (r.site) counts.set(r.site, (counts.get(r.site) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

function statusLine(r: CourseResource): string {
  if (r.status === "kept") return "Kept in your resources, for this lesson.";
  if (r.status === "failed") return r.problem ?? "It couldn't be kept.";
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
  const waiting = resources.filter((r) => r.status === "waiting" && r.kind === "link");
  const sites = bySite(waiting);

  /** A PDF's text, kept for the lesson; a scan (no text) is said to be one. */
  async function keepPdf(r: CourseResource, pdf: File, url: string | null) {
    const read = await readFileText(pdf, MAX_TEXT, true);
    put((await api.keepCourseText(r.id, { title: `${r.lesson}: ${pdf.name}`.slice(0, 300), text: read.text, url })).resource);
  }

  async function downloadAll() {
    setError(null);
    for (const [i, r] of waiting.entries()) {
      setProgress(`Downloading ${i + 1} of ${waiting.length}: ${r.lesson}…`);
      try {
        const got = await api.downloadCourseResource(r.id);
        if ("resource" in got) put(got.resource);
        else {
          try {
            await keepPdf(r, got.pdf, got.url);
          } catch (err) {
            // Its PDF came but can't be read here (a password, a broken file): said on its row, with Add the file.
            put((await api.failCourseResource(r.id, `${(err as Error).message} Add the file's text another way.`.slice(0, 300))).resource);
          }
        }
      } catch (err) {
        setError(`${r.lesson}: ${(err as Error).message}`);
      }
    }
    setProgress(null);
    setListOpen(true);
    onKept();
  }

  async function addFile(r: CourseResource, text: string, name: string) {
    setError(null);
    try {
      put((await api.keepCourseText(r.id, { title: `${r.lesson}: ${name}`.slice(0, 300), text, url: null })).resource);
      onKept();
    } catch (err) {
      setError((err as Error).message);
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
            {waiting.length} link{waiting.length === 1 ? "" : "s"} to download, from {sites.map(([site, n]) => `${site} (${n})`).join(", ")}.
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
              <span className="muted course-resource-address" title={r.address}>{r.address}</span>
              <span className={r.status === "failed" ? "error-text" : "hint"}>{statusLine(r)}</span>
              {r.status !== "kept" && (r.status === "failed" || r.kind === "file") && (
                <FileTextButton maxChars={MAX_TEXT} label="Add the file" onText={(text, name) => void addFile(r, text, name)} />
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
