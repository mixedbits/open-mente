import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CourseResource } from "./api.ts";

// A lesson's readings, downloaded as it is built (GU4).

let rows: CourseResource[] = [];
const downloaded: number[] = [];
/** What downloading a row comes to: kept, failed with why, or an error thrown. */
let comesTo: (r: CourseResource) => Partial<CourseResource> | Error;
const set = (id: number, over: Partial<CourseResource>) => {
  rows = rows.map((r) => (r.id === id ? { ...r, ...over } : r));
  return { resource: rows.find((r) => r.id === id)! };
};
vi.mock("./api.ts", () => ({
  listCourseResources: async () => ({ resources: rows }),
  downloadCourseResource: async (id: number) => {
    downloaded.push(id);
    const came = comesTo(rows.find((r) => r.id === id)!);
    if (came instanceof Error) throw came;
    return set(id, came);
  },
  failCourseResource: async (id: number, problem: string) => set(id, { status: "failed", problem }),
}));
const { keepReadings } = await import("./courseDownload.ts");

const row = (id: number, conceptId: string, over: Partial<CourseResource> = {}): CourseResource => ({ id, conceptId, lesson: "Induction", address: `https://example.edu/${id}.html`, kind: "link", site: "example.edu", status: "waiting", problem: null, sourceId: null, pages: null, documentId: null, chosen: false, ...over });

beforeEach(() => {
  rows = [];
  downloaded.length = 0;
  comesTo = () => ({ status: "kept" });
});

describe("a lesson's readings (GU4)", () => {
  it("downloads the lesson's own waiting rows, once however often it is asked", async () => {
    rows = [row(1, "a"), row(2, "b"), row(3, "a", { status: "kept" }), row(4, "a", { kind: "file" }), row(5, "a", { kind: "file", chosen: true })];
    await Promise.all([keepReadings("g", "a"), keepReadings("g", "a")]);
    expect(downloaded).toEqual([1, 5]);
  });

  it("says why when none could be kept, and lets the lesson be built when asked again", async () => {
    rows = [row(1, "a")];
    comesTo = () => ({ status: "failed", problem: "It needs a sign-in." });
    await expect(keepReadings("g", "a")).rejects.toThrow("It needs a sign-in.");
    await keepReadings("g", "a");
    expect(downloaded).toEqual([1]);
  });

  it("marks a row whose download broke as failed, and goes on with what was kept", async () => {
    rows = [row(1, "a"), row(2, "a")];
    comesTo = (r) => (r.id === 1 ? new Error("Out of reach.") : { status: "kept" });
    await keepReadings("g", "a");
    expect(rows.map((r) => r.status)).toEqual(["failed", "kept"]);
  });
});
