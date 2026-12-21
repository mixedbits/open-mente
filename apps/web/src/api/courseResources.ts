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
}

export const listCourseResources = (slug: string) => call<{ resources: CourseResource[] }>(`/api/goals/${encodeURIComponent(slug)}/course-resources`);

/** Downloads one link: a page is kept by the gateway; a PDF comes back as a file, for the page to read. */
export async function downloadCourseResource(id: number): Promise<{ resource: CourseResource } | { pdf: File; url: string }> {
  const res = await fetch(`/api/course-resources/${id}/download`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  if (res.ok && (res.headers.get("content-type") ?? "").includes("application/pdf")) {
    const url = decodeURI(res.headers.get("x-resource-url") ?? "");
    const name = decodeURIComponent(url.split("/").filter(Boolean).at(-1) ?? "reading.pdf");
    return { pdf: new File([await res.blob()], name, { type: "application/pdf" }), url };
  }
  const data = (await res.json().catch(() => ({}))) as { resource?: CourseResource; message?: string };
  if (!res.ok || !data.resource) throw new ApiError(data.message ?? `Request failed (${res.status}).`);
  return { resource: data.resource };
}

/** The text read from a resource's PDF, or from the file added for it, kept for its lesson. */
export const keepCourseText = (id: number, body: { title: string; text: string; url: string | null }) =>
  send<{ resource: CourseResource }>("POST", `/api/course-resources/${id}/text`, body);
