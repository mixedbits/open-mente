import { ApiError, call, send } from "./http.ts";

/** A lesson's link or file name from a course's CSV (SC2a), and what downloading it came to. */
export interface CourseResource {
  id: number;
  conceptId: string;
  lesson: string;
  address: string;
  kind: "link" | "file";
  site: string | null;
  status: "waiting" | "kept" | "failed";
  problem: string | null;
  sourceId: number | null;
  /** The pages of it its row names ("12–30"), for its lesson to read (SC2b). */
  pages: string | null;
  /** The course document its PDF was kept as (SC2b), for its figures. */
  documentId: number | null;
  /** A file name whose file was chosen with the CSV at Create (SC2c): Download reads it. */
  chosen: boolean;
  /** Its PDF is a scan (GU3a): its pages are kept as pictures for its lesson (GU3c). */
  scan?: boolean;
  /** A scan's pages its lesson reads that have no picture yet (GU3c): to draw. */
  pictures?: number[];
}

export const listCourseResources = (slug: string) => call<{ resources: CourseResource[] }>(`/api/goals/${encodeURIComponent(slug)}/course-resources`);

/** An address as it reads, or as it came when its escapes are broken (`a%ZZ.pdf`). */
const decoded = (decode: (s: string) => string, s: string) => {
  try {
    return decode(s);
  } catch {
    return s;
  }
};

/** Downloads one link: a page is kept by the gateway; a PDF comes back as a file, for the page to read. */
export async function downloadCourseResource(id: number): Promise<{ resource: CourseResource } | { pdf: File; url: string }> {
  const res = await fetch(`/api/course-resources/${id}/download`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (res.ok && (res.headers.get("content-type") ?? "").includes("application/pdf")) {
    const url = decoded(decodeURI, res.headers.get("x-resource-url") ?? "");
    // A file chosen at Create (SC2c) comes with its name; a download, with its address.
    const name = decoded(decodeURIComponent, res.headers.get("x-resource-name") || (url.split("/").filter(Boolean).at(-1) ?? "reading.pdf"));
    return { pdf: new File([await res.blob()], name, { type: "application/pdf" }), url };
  }
  const data = (await res.json().catch(() => ({}))) as { resource?: CourseResource; message?: string };
  if (!res.ok || !data.resource) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return { resource: data.resource };
}

/** The text read from a resource's PDF, or from the file added for it, kept for its lesson. */
export const keepCourseText = (id: number, body: { title: string; text: string; url: string | null }) =>
  send<{ resource: CourseResource }>("POST", `/api/course-resources/${id}/text`, body);

/** A PDF the page couldn't read, marked on its row so its file can be added instead. */
export const failCourseResource = (id: number, problem: string) =>
  send<{ resource: CourseResource }>("POST", `/api/course-resources/${id}/failed`, { problem });

/** A PDF the learner added for a resource (SC2b), base64: kept with its document once its pages are. */
export const addCourseFile = (id: number, data: string) => send<{ resource: CourseResource }>("POST", `/api/course-resources/${id}/file`, { data });

/** A resource's PDF read page by page (SC2b): kept as its text is, and as a course document of its lesson's. */
export const keepCourseDocument = (id: number, body: { title: string; pages: string[]; url: string | null }) =>
  send<{ resource: CourseResource }>("POST", `/api/course-resources/${id}/document`, body);

/** One figure cut from a resource's PDF. */
export const addCourseFigure = (id: number, figure: { page: number; caption: string; width: number; height: number; contentType: string; data: string }) =>
  send<{ figure: { id: string } }>("POST", `/api/course-resources/${id}/figures`, figure);

/** A scan's page, drawn here as a JPEG (base64), kept for a lesson guided by the scan to be written from (GU3c). */
export const addScanPicture = (id: number, picture: { page: number; data: string }) => send<{ ok: true }>("POST", `/api/course-resources/${id}/pictures`, picture);

/** A file chosen with a course's CSV at Create (SC2c): a PDF, base64, or another file's text, kept for the rows naming it. */
export const keepChosenCourseFile = (slug: string, body: { name: string; data: string } | { name: string; text: string }) =>
  send<{ ok: true }>("POST", `/api/goals/${encodeURIComponent(slug)}/course-files`, body);
