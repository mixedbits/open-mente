import { describe, expect, it } from "vitest";
import { guessRoles, parseCsv, readCourse, readCsvTable, resourcesOf, type CsvRole } from "./courseCsv.ts";

const OCW = "https://ocw.mit.edu/courses/6-042j-mathematics-for-computer-science-fall-2010/resources";
/** MIT 6.042's breakdown, as Joel gave it (2026-12-20), cut to its first two parts. */
const MCS = `part,part_title,chapter,chapter_title,pdf_url
I,Proofs,1,Propositions,${OCW}/mit6_042jf10_chap01/
I,Proofs,2,Patterns of proof,${OCW}/mit6_042jf10_chap02/
I,Proofs,3,Induction,${OCW}/mit6_042jf10_chap03/
I,Proofs,4,Number theory,${OCW}/mit6_042jf10_chap04/
II,Structures,5,Graph theory,${OCW}/mit6_042jf10_chap05/
II,Structures,6,Directed graphs,${OCW}/mit6_042jf10_chap06/
II,Structures,7,Relations and partial orders,${OCW}/mit6_042jf10_chap07/
II,Structures,8,State machines,
`;

describe("parseCsv", () => {
  it("reads quoted fields, doubled quotes, line breaks inside quotes and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\r\n\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
  });
});

describe("readCsvTable", () => {
  it("takes a table and leaves notes with a comma as notes", () => {
    expect(readCsvTable(MCS)?.rows).toHaveLength(8);
    expect(readCsvTable("Read chapter 1, then 2.\nDo the exercises.\nAsk about proofs, induction.")).toBeNull();
    expect(readCsvTable("a,b\n1,2\n3")).toBeNull();
  });
});

describe("guessRoles", () => {
  it("finds 6.042's group, its number, the lesson, its number and the resource", () => {
    expect(guessRoles(readCsvTable(MCS)!)).toEqual<CsvRole[]>(["groupNumber", "group", "lessonNumber", "lesson", "resource"]);
  });

  it("goes by the values when the headers say nothing, and finds a long text as the description", () => {
    const csv = `a,b,c
Week 1,Limits,"What a limit is, from tables and graphs, and when one doesn't exist"
Week 1,Continuity,"Continuous functions, the kinds of discontinuity, and the intermediate value theorem"
Week 2,Derivatives,"The derivative as a limit, as a rate of change and as a slope, with the first rules"`;
    expect(guessRoles(readCsvTable(csv)!)).toEqual<CsvRole[]>(["group", "lesson", "description"]);
  });
});

describe("readCourse", () => {
  it("groups the lessons where the group changes, with numbers in the group's title and the lesson's place", () => {
    const table = readCsvTable(MCS)!;
    const read = readCourse(table, guessRoles(table));
    expect(read.problems).toEqual([]);
    expect(read.lessons).toBe(8);
    expect(read.outline.groups.map((g) => [g.title, g.lessons.length])).toEqual([["Part I: Proofs", 4], ["Part II: Structures", 4]]);
    expect(read.outline.groups[0]!.lessons[0]).toEqual({ title: "Propositions", ref: "Part I: Proofs, Chapter 1: Propositions", description: null });
  });

  it("leaves out a row with no lesson name, saying so, and says what keeps the course from being made", () => {
    const table = readCsvTable(MCS.replace("Induction", ""))!;
    const roles = guessRoles(table);
    expect(readCourse(table, roles).skipped).toEqual([{ row: 4, why: "No lesson name: left out." }]);
    expect(readCourse(table, roles.map((r) => (r === "lesson" ? "unused" : r))).problems).toEqual(["Choose the column that names the lessons."]);
    expect(readCourse(table, roles.map((r) => (r === "group" ? "lesson" : r))).problems).toEqual(["Only one column can be Lesson."]);
  });

  it("puts every lesson in one group when no column groups them", () => {
    const table = readCsvTable(MCS)!;
    const read = readCourse(table, ["unused", "unused", "unused", "lesson", "unused"]);
    expect(read.outline.groups).toHaveLength(1);
    expect(read.outline.groups[0]!.title).toBeNull();
  });
});

describe("resourcesOf", () => {
  it("takes each resource column's cell, split at semicolons", () => {
    expect(resourcesOf(["x", "a.pdf; https://e.org/b", ""], ["lesson", "resource", "resource"])).toEqual(["a.pdf", "https://e.org/b"]);
  });
});
