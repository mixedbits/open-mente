import { describe, expect, it } from "vitest";
import { dueIn, rowKind, fileKey, guessRoles, matchCourseFiles, pagesIn, parseCsv, readCourse, readCsvTable, resourcesOf, type CsvRole } from "./courseCsv.ts";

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

  it("opens a quoted field after the space a hand-written CSV puts after a comma", () => {
    expect(parseCsv('1, "Sets, relations", https://a')).toEqual([["1", "Sets, relations", "https://a"]]);
  });
});

describe("readCsvTable", () => {
  it("takes a table and leaves notes with a comma as notes", () => {
    expect(readCsvTable(MCS)?.rows).toHaveLength(8);
    expect(readCsvTable("Read chapter 1, then 2.\nDo the exercises.\nAsk about proofs, induction.")).toBeNull();
    expect(readCsvTable("a,b\n1,2\n3")).toBeNull();
    // A comma on every line splits notes into rows of one width: nothing in them is a course's.
    expect(readCsvTable("Hello, world\nThis is my note, about stuff\nAnd more, ok\nStill more, yes")).toBeNull();
  });

  it("drops the empty column a comma ending every line makes", () => {
    expect(readCsvTable("week,topic,reading,\n1,Sets,a.pdf,\n1,Logic,b.pdf,\n2,Proofs,c.pdf,")?.header).toEqual(["week", "topic", "reading"]);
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

  it("groups by a week number with no name beside it", () => {
    const csv = "week,topic,reading\n1,Sets,a.pdf\n1,Logic,b.pdf\n2,Proofs,c.pdf\n2,Induction,d.pdf";
    const table = readCsvTable(csv)!;
    expect(guessRoles(table)).toEqual<CsvRole[]>(["groupNumber", "lesson", "resource"]);
    expect(readCourse(table, guessRoles(table)).outline.groups.map((g) => g.title)).toEqual(["Week 1", "Week 2"]);
  });
});

describe("readCourse", () => {
  it("groups the lessons where the group changes, with numbers in the group's title and the lesson's place", () => {
    const table = readCsvTable(MCS)!;
    const read = readCourse(table, guessRoles(table));
    expect(read.problems).toEqual([]);
    expect(read.lessons).toBe(8);
    expect(read.outline.groups.map((g) => [g.title, g.lessons.length])).toEqual([["Part I: Proofs", 4], ["Part II: Structures", 4]]);
    expect(read.outline.groups[0]!.lessons[0]).toEqual({ title: "Propositions", ref: "Part I: Proofs, Chapter 1: Propositions", description: null, resources: [`${OCW}/mit6_042jf10_chap01/`], pages: null, due: null });
    // A row with no link has none.
    expect(read.outline.groups[1]!.lessons[3]!.resources).toEqual([]);
  });

  it("leaves out a row with no lesson name, saying so, and says what keeps the course from being made", () => {
    const table = readCsvTable(MCS.replace("Induction", ""))!;
    const roles = guessRoles(table);
    expect(readCourse(table, roles).skipped).toEqual([{ row: 4, why: "No lesson name: left out." }]);
    expect(readCourse(table, roles.map((r) => (r === "lesson" ? "unused" : r))).problems).toEqual(["Choose the column that names the lessons."]);
    expect(readCourse(table, roles.map((r) => (r === "group" ? "lesson" : r))).problems).toEqual(["Only one column can be Lesson."]);
  });

  it("leaves out a lesson name of one letter, and cuts a long group's name to what a roadmap holds", () => {
    const long = "A very long name for a part of the course, ".repeat(4).trim();
    const table = readCsvTable(MCS.replace("Induction", "X").replaceAll(",Proofs,", `,"${long}",`))!;
    const read = readCourse(table, guessRoles(table));
    expect(read.skipped).toEqual([{ row: 4, why: "A lesson name needs two letters or more: left out." }]);
    expect(read.outline.groups[0]!.title!.length).toBe(120);
  });

  it("says when two lessons have the same name", () => {
    const table = readCsvTable(MCS.replace("Number theory", "Induction"))!;
    expect(readCourse(table, guessRoles(table)).problems).toEqual(['Two lessons are named "Induction": give each its own name in the CSV.']);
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

describe("a pages column (SC2b)", () => {
  it("is found by its ranges, or by its header with pages alone, and each row's pages go with its lesson", () => {
    const BOOK = "topic,reading,pp\nLogic,book.pdf,1-12\nSets,book.pdf,13–30\nRelations,book.pdf,p. 31\n";
    const table = readCsvTable(BOOK)!;
    const roles = guessRoles(table);
    expect(roles).toEqual(["lesson", "resource", "pages"]);
    expect(readCourse(table, roles).outline.groups[0]!.lessons.map((l) => l.pages)).toEqual(["1–12", "13–30", "31"]);
    // Without a header saying so, single numbers are a lesson's number, not its pages.
    const RANGES = "topic,reading,where\nLogic,book.pdf,1-12\nSets,book.pdf,13 to 30\nRelations,book.pdf,pp. 31-40\n";
    expect(guessRoles(readCsvTable(RANGES)!)).toEqual(["lesson", "resource", "pages"]);
    expect(pagesIn("40-31")).toBeNull();
    expect(pagesIn("ch. 3")).toBeNull();
  });
});

describe("files chosen with the CSV (SC2c)", () => {
  const lesson = (title: string, resources: string[]) => ({ title, ref: title, description: null, resources, pages: null, due: null });
  const outline = { groups: [{ title: null, lessons: [lesson("Propositions", ["readings/Book.pdf"]), lesson("Induction", ["book.pdf", "https://course.test/notes.pdf"]), lesson("Sets", ["sets.txt"])] }], homework: [], exams: [] };
  it("matches a cell's file name to a chosen file by its name, without its folder or its case, once", () => {
    expect(fileKey("https://course.test/book.pdf")).toBeNull();
    const { matched, unnamed, missing } = matchCourseFiles(outline, [{ name: "BOOK.pdf" }, { name: "slides.pdf" }]);
    expect(matched).toEqual([{ name: "BOOK.pdf" }]);
    expect(unnamed).toEqual([{ name: "slides.pdf" }]);
    expect(missing).toEqual(["sets.txt"]);
  });
});

describe("homework, exams and dates (SC3)", () => {
  const csv = `type,topic,due,reading
lesson,Sets,2027-02-01,
lesson,Logic,,
homework,Problem set 1,"Feb 8, 2027",ps1.pdf
exam,Midterm,2/15/2027,
lesson,Proofs,soon,
lesson,Induction,,`;
  const table = readCsvTable(csv)!;

  it("finds the column of row kinds and the one of dates", () => {
    expect(guessRoles(table)).toEqual<CsvRole[]>(["kind", "lesson", "due", "resource"]);
  });

  it("reads homework and exam rows apart from the lessons, each after the lesson above it", () => {
    const read = readCourse(table, guessRoles(table));
    expect(read.lessons).toBe(4);
    expect(read.outline.homework).toEqual([{ title: "Problem set 1", due: "2027-02-08", after: 1, description: null, resources: ["ps1.pdf"] }]);
    expect(read.outline.exams).toEqual([{ title: "Midterm", due: "2027-02-15", after: 1 }]);
    expect(read.outline.groups.flatMap((g) => g.lessons).map((l) => l.due)).toEqual(["2027-02-01", null, null, null]);
    expect(read.skipped).toEqual([{ row: 6, why: `"soon" isn't a date this reads: the row has none.`, kept: true }]);
    expect(matchCourseFiles(read.outline, []).missing).toEqual(["ps1.pdf"]);
  });

  it("takes an assignment column beside the topics for no kind of row, and a bare Date or When as the class days", () => {
    const beside = readCsvTable("week,topic,assignment\n1,Limits,HW 1\n1,Derivatives,\n2,Integrals,HW 2\n2,Series,")!;
    expect(guessRoles(beside)).not.toContain("kind");
    expect(readCourse(beside, guessRoles(beside)).lessons).toBe(4);
    // A column headed only Date is the day each class meets (CAL6), also with no column of row kinds.
    const dated = readCsvTable("date,topic\n2027-01-05,Sets\n2027-01-07,Logic\n2027-01-12,Proofs")!;
    expect(guessRoles(dated)).toEqual<CsvRole[]>(["due", "lesson"]);
    expect(readCourse(dated, guessRoles(dated)).outline.groups.flatMap((g) => g.lessons).map((l) => l.due)).toEqual(["2027-01-05", "2027-01-07", "2027-01-12"]);
    expect(guessRoles(readCsvTable("when,topic\n2027-01-05,Sets\n2027-01-07,Logic\n2027-01-12,Proofs")!)).toEqual<CsvRole[]>(["due", "lesson"]);
    expect(guessRoles(readCsvTable("topic,due_date\nSets,2027-01-05\nLogic,2027-01-07\nProofs,2027-01-12")!)).toEqual<CsvRole[]>(["lesson", "due"]);
    const session = readCsvTable("unit,session\n1,Lecture 1: tooling\n1,Test-driven development\n2,Lecture 4: review\n2,Refactoring")!;
    expect(guessRoles(session)).not.toContain("kind");
    expect(dueIn("Decision 3")).toBeNull();
  });

  it("takes a column naming homework or quizzes on every row for no kind of row", () => {
    for (const csv of ["week,topic,assignment\n1,Limits,HW 1\n1,Derivatives,HW 2\n2,Integrals,HW 3\n2,Series,HW 4", "week,topic,quiz\n1,Limits,Quiz-1\n2,Derivatives,Quiz-2\n3,Integrals,Quiz-3", "topic,homework\nLimits,Problem set 1\nDerivatives,Problem set 2\nIntegrals,Problem set 3\nSeries,Reading"]) {
      const table = readCsvTable(csv)!;
      expect(guessRoles(table), csv).not.toContain("kind");
      expect(readCourse(table, guessRoles(table)).outline.homework, csv).toEqual([]);
    }
    expect(rowKind("Quiz-1")).toBe("exam");
    expect(guessRoles(readCsvTable("topic,Deadlines\nSets,2027-01-05\nLogic,2027-01-07\nProofs,2027-01-12")!)).toEqual<CsvRole[]>(["lesson", "due"]);
  });

  it("numbers homework with no name, and finds the lessons' column when such rows leave it blank", () => {
    const table = readCsvTable("type,title\nlecture,Sets\nhomework,\nlecture,Logic\nhomework,\nlecture,Proofs")!;
    const read = readCourse(table, guessRoles(table));
    expect(read.problems).toEqual([]);
    expect(read.outline.homework.map((h) => h.title)).toEqual(["Homework 1", "Homework 2"]);
  });

  it("reads dates however a course writes them, and a day with no year as the next one", () => {
    const today = new Date("2026-12-21T12:00:00Z");
    for (const [cell, day] of [["Mon, March 3rd 2027", "2027-03-03"], ["3 Mar 2027", "2027-03-03"], ["14/2/2027", "2027-02-14"], ["Feb 14", "2027-02-14"], ["Dec 10", "2026-12-10"], ["2/30/2027", null], ["week 3", null]]) expect(dueIn(cell!, today), cell!).toBe(day);
    expect(["HW 2", "Problem set", "Midterm exam", "Final", "Lecture", ""].map(rowKind)).toEqual(["homework", "homework", "exam", "exam", "lesson", "lesson"]);
  });
});
