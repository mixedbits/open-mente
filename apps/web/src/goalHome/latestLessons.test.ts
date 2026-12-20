import { describe, expect, it } from "vitest";
import { latestLessons } from "./useLessonRows.ts";

describe("each concept's latest finished lesson", () => {
  it("keeps the first one listed for each concept (the list is newest first)", () => {
    const lessons = [
      { id: "s3", conceptId: "a" },
      { id: "s2", conceptId: "b" },
      { id: "s1", conceptId: "a" },
    ];
    expect([...latestLessons(lessons)]).toEqual([
      ["a", "s3"],
      ["b", "s2"],
    ]);
  });
});
