/**
 * A course given as a CSV (SC1, D168): its rows read by code, in the browser, and the role each column plays
 * guessed from its header and its values. Columns vary per course (MIT 6.042's: `part,part_title,chapter,
 * chapter_title,pdf_url`); what matters is a group, the lesson's name and its resources. No model is asked.
 */

export type CsvRole = "group" | "groupNumber" | "lesson" | "lessonNumber" | "resource" | "pages" | "description" | "kind" | "due" | "unused";

export const ROLE_LABELS: Record<CsvRole, string> = {
  group: "Group",
  groupNumber: "Group number",
  lesson: "Lesson",
  lessonNumber: "Lesson number",
  resource: "Resource",
  pages: "Pages",
  description: "Description",
  kind: "Kind of row",
  due: "Due date",
  unused: "Not used",
};

export interface CsvTable {
  header: string[];
  rows: string[][];
}

/** A lesson as it is sent to make the roadmap: its name, where it sits in the course, and what it covers. */
export interface OutlineLesson {
  title: string;
  ref: string;
  description: string | null;
  /** Its row's links and file names, downloaded (or added) once the roadmap is approved (SC2a). */
  resources: string[];
  /** The pages of its PDF it reads, "12–30" or "7" (SC2b). */
  pages: string | null;
  /** When it is due, YYYY-MM-DD (SC3). */
  due: string | null;
}

export interface CourseOutline {
  groups: { title: string | null; lessons: OutlineLesson[] }[];
  /** Homework and exam rows (SC3): each with the lesson it comes after, counted through the course. */
  homework: { title: string; due: string | null; after: number; description: string | null; resources: string[] }[];
  exams: { title: string; due: string | null; after: number }[];
}

/** What a roadmap can hold (the planner's own limits, DESIGN §8.2). */
export const MIN_LESSONS = 3;
export const MAX_LESSONS = 60;
export const MAX_GROUPS = 16;
/** Homework rows, and exam rows (quizzes count). */
export const MAX_ROWS = 60;
/** A row's resources kept: more is a reading list, not a lesson's reading. */
export const MAX_RESOURCES = 8;

/** Splits CSV text into rows of fields (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (src[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && field.trim() === "") {
      // A quote opens a field also after the space a hand-written CSV puts after each comma.
      field = "";
      quoted = true;
    }
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some((f) => f !== ""));
}

/**
 * The text as a table: a header and rows of the same width, with an empty last column (a comma ending every
 * line, as some programs write) dropped. Null when it isn't one: one column, fewer than two rows under the
 * header, rows of different widths, or nothing a course's table has (`looksLikeCourse`).
 */
export function readCsvTable(text: string): CsvTable | null {
  let [header, ...rows] = parseCsv(text);
  while (header && header.length > 1 && header.at(-1) === "" && rows.every((r) => r.length === header!.length && r.at(-1) === "")) {
    header = header.slice(0, -1);
    rows = rows.map((r) => r.slice(0, -1));
  }
  if (!header || header.length < 2 || rows.length < 2) return null;
  if (header.some((h) => h === "")) return null;
  if (!rows.every((r) => r.length === header.length)) return null;
  const table = { header, rows };
  return looksLikeCourse(table) ? table : null;
}

/**
 * Notes with a comma on every line split into rows of the same width too. A course's table has something
 * notes don't: a header that names a role (lesson, week, reading…), a column of links or files, one of numbers,
 * or one whose values repeat in runs down the rows (a group).
 */
function looksLikeCourse({ header, rows }: CsvTable): boolean {
  const named = header.some((h) => [LESSON_WORDS, GROUP_WORDS, DESCRIPTION_WORDS, RESOURCE_WORDS].some((w) => w.test(h)));
  const shaped = header.some((_, c) => {
    const values = filled(rows, c);
    return share(values, URL_VALUE) >= 0.5 || share(values, FILE_VALUE) >= 0.5 || (values.length > 0 && share(values, LABEL_VALUE) === 1) || inRuns(rows, c);
  });
  return named || shaped;
}

const URL_VALUE = /^https?:\/\/\S+$/i;
const FILE_VALUE = /^[^\s/\\]+\.(?:pdf|html?|txt|md)$/i;
/** A number or a short label beside a name: 1, 2.3, IV, A, 3a. */
const LABEL_VALUE = /^(?:\d+(?:\.\d+)*[a-z]?|[ivxlcdm]+|[a-z])[.)]?$/i;

/** A range of pages, as a course lists a reading's: "12-30", "pp. 4–9", "12 to 30". */
const PAGES_VALUE = /^(?:pp?\.?\s*|pages?\s*)?\d{1,5}\s*(?:[-–—]|to)\s*\d{1,5}$/i;
/** A pages column by its header: then one page alone ("7", "p. 7") counts too. */
const PAGES_HEADER = /^\s*(?:pages?|pp\.?|page[ _-]?range|page[ _-]?numbers?)\s*$/i;
const ONE_PAGE = /^(?:pp?\.?\s*|pages?\s*)?\d{1,5}$/i;

/** A cell's pages as the outline gives them, "12–30" or "7"; null when it says none (or a range that runs backward). */
export function pagesIn(cell: string): string | null {
  const m = /^(?:pp?\.?\s*|pages?\s*)?(\d{1,5})\s*(?:(?:[-–—]|to)\s*(\d{1,5}))?$/i.exec(cell.trim());
  if (!m) return null;
  const from = Number(m[1]);
  const to = m[2] ? Number(m[2]) : from;
  if (from < 1 || to < from) return null;
  return to === from ? String(from) : `${from}–${to}`;
}

/** A row's kind, by its cell: a homework row or an exam row; anything else (or nothing) is a lesson. */
const HOMEWORK_VALUE = /^(?:homework|hw|h\.w\.|assignment|problem[ -]?set|p[ -]?set|pset|worksheet)\b/i;
const EXAM_VALUE = /^(?:exam|examination|mid[ -]?term|final(?: exam)?|test|quiz)\b(?!-[a-z])/i;
const LESSON_VALUE = /^(?:lesson|lecture|class|session|reading|recitation|topic)\b/i;
export const rowKind = (cell: string): "homework" | "exam" | "lesson" => (HOMEWORK_VALUE.test(cell.trim()) ? "homework" : EXAM_VALUE.test(cell.trim()) ? "exam" : "lesson");
const KIND_HEADER = /^\s*(?:type|kind|category|row[ _-]?type)\s*$/i;
/** A header of due dates; a bare "date" may be the lectures' own, so it counts only beside a column of row kinds. */
const DUE_HEADER = /\b(?:due|deadlines?|exam date)\b/i;
const DATE_HEADER = /^(?:date|when)$/i;
/** `due_date` and `exam-date` read as their words. */
const words = (header: string) => header.replace(/[_-]+/g, " ").trim();

const DAY_MS = 86_400_000;
const FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** 1–12 for a month's name or a start of it ("feb", "sept"); 0 for another word ("decision"). */
const monthOf = (word: string) => FULL_MONTHS.findIndex((m) => m.startsWith(word)) + 1;

/**
 * A cell's date as YYYY-MM-DD, or null: "2027-02-14", "Feb 14, 2027", "14 February", "2/14/2027" (month first,
 * unless the first number can't be a month). With no year, the next time that day comes (one just past counts).
 */
export function dueIn(cell: string, today: Date = new Date()): string | null {
  const text = cell.trim().toLowerCase().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/, "").replace(/(\d)(?:st|nd|rd|th)\b/g, "$1");
  let y: number | null = null;
  let m = 0;
  let d = 0;
  let found: RegExpExecArray | null;
  if ((found = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text))) [y, m, d] = [Number(found[1]), Number(found[2]), Number(found[3])];
  else if ((found = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(text))) {
    const [a, b] = [Number(found[1]), Number(found[2])];
    [m, d] = a > 12 ? [b, a] : [a, b];
    y = found[3] ? Number(found[3].length === 2 ? `20${found[3]}` : found[3]) : null;
  } else if ((found = /^([a-z]{3,})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(text))) [m, d, y] = [monthOf(found[1]!), Number(found[2]), found[3] ? Number(found[3]) : null];
  else if ((found = /^(\d{1,2})[\s-]+([a-z]{3,})\.?(?:[,\s-]+(\d{4}))?$/.exec(text))) [d, m, y] = [Number(found[1]), monthOf(found[2]!), found[3] ? Number(found[3]) : null];
  else return null;
  const on = (year: number) => {
    const at = new Date(Date.UTC(year, m - 1, d));
    return at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at : null;
  };
  let at = y === null ? on(today.getUTCFullYear()) : on(y);
  if (y === null && at && at.getTime() < today.getTime() - 60 * DAY_MS) at = on(today.getUTCFullYear() + 1);
  return at ? at.toISOString().slice(0, 10) : null;
}

const LESSON_WORDS = /title|lesson|topic|chapter|lecture|session|name|subject/i;
const GROUP_WORDS = /part|unit|module|week|section|group|block|term/i;
const DESCRIPTION_WORDS = /desc|objective|summary|note|about|outcome/i;
const RESOURCE_WORDS = /url|link|pdf|reading|resource|file/i;

function filled(rows: readonly string[][], c: number): string[] {
  return rows.map((r) => r[c] ?? "").filter((v) => v !== "");
}

function share(values: readonly string[], test: RegExp): number {
  return values.length ? values.filter((v) => test.test(v)).length / values.length : 0;
}

/** The rows at which a column's value changes from the row above (row 0 always counts). */
function changes(rows: readonly string[][], c: number): string {
  return rows.map((r, i) => (i === 0 || r[c] !== rows[i - 1]![c] ? "1" : "0")).join("");
}

/** A column's values come in runs down the rows: each value once, in one stretch, and fewer values than rows. */
function inRuns(rows: readonly string[][], c: number): boolean {
  const values = rows.map((r) => r[c] ?? "");
  const distinct = new Set(values).size;
  return distinct < values.length && changes(rows, c).split("1").length - 1 === distinct;
}

/**
 * Which column plays which role, guessed from headers and values: a column of addresses (or file names) is a
 * resource; a label column (I, II; 1, 2) numbers whichever column changes on the same rows; a text column
 * whose values come in runs is the group; the text column that changes on every row is the lesson's name,
 * one with a lesson-like header first; a remaining column of long text is a description.
 */
export function guessRoles({ header, rows }: CsvTable): CsvRole[] {
  const roles: CsvRole[] = header.map(() => "unused");
  const values = header.map((_, c) => filled(rows, c));
  const free = (c: number) => roles[c] === "unused" && values[c]!.length > 0;

  // A column that says which rows are homework or exams: by its header, or filled on every row with short kind words.
  // (An "Assignment" column filled beside some topics is not one: its blank rows are lessons beside homework.)
  const kind = header.findIndex(
    (h, c) =>
      free(c) &&
      values[c]!.some((v) => rowKind(v) !== "lesson") &&
      (KIND_HEADER.test(words(h)) ||
        // (Mostly lessons, by their own word: a column of "HW 1", "HW 2" beside the topics names homework, not rows.)
        (values[c]!.length === rows.length && values[c]!.every((v) => v.length <= 20 && (rowKind(v) !== "lesson" || LESSON_VALUE.test(v))) && share(values[c]!, LESSON_VALUE) > 0.5)),
  );
  if (kind >= 0) roles[kind] = "kind";
  const due = header.findIndex((h, c) => free(c) && (DUE_HEADER.test(words(h)) || (kind >= 0 && DATE_HEADER.test(words(h)) && share(rows.filter((r) => r[c]).map((r) => (rowKind(r[kind] ?? "") === "lesson" ? "lesson" : "other")), /^other$/) > 0.5)) && values[c]!.filter((v) => dueIn(v)).length >= values[c]!.length * 0.5);
  if (due >= 0) roles[due] = "due";

  header.forEach((h, c) => {
    if (share(values[c]!, URL_VALUE) >= 0.5 || (RESOURCE_WORDS.test(h) && share(values[c]!, FILE_VALUE) >= 0.5)) roles[c] = "resource";
  });
  // A column of page ranges (or of pages, under a header that says so) names each row's pages of its PDF.
  const pagesCol = header.findIndex(
    (h, c) => free(c) && ((share(values[c]!, PAGES_VALUE) >= 0.8 && !inRuns(rows, c)) || (PAGES_HEADER.test(h) && values[c]!.every((v) => PAGES_VALUE.test(v) || ONE_PAGE.test(v)))),
  );
  if (pagesCol >= 0) roles[pagesCol] = "pages";
  // The rest is read from the lessons' own rows: a homework or exam row may leave the group or the name blank.
  if (kind >= 0) {
    rows = rows.filter((r) => rowKind(r[kind] ?? "") === "lesson");
    header.forEach((_, c) => (values[c] = filled(rows, c)));
  }
  const labels = header.map((_, c) => free(c) && share(values[c]!, LABEL_VALUE) === 1);
  const texts = header.map((_, c) => free(c) && !labels[c]);

  const byHeader = (cs: number[], words: RegExp) => [...cs.filter((c) => words.test(header[c]!)), ...cs.filter((c) => !words.test(header[c]!))];
  const textCols = header.map((_, c) => c).filter((c) => texts[c]);

  const group = byHeader(textCols.filter((c) => inRuns(rows, c)), GROUP_WORDS)[0];
  if (group !== undefined) roles[group] = "group";
  const everyRow = textCols.filter((c) => roles[c] === "unused" && new Set(values[c]).size >= rows.length * 0.8);
  const lesson = byHeader(everyRow, LESSON_WORDS)[0];
  if (lesson !== undefined) roles[lesson] = "lesson";

  header.forEach((_, c) => {
    if (!labels[c]) return;
    const at = changes(rows, c);
    // A week or unit number with no name beside it groups the lessons on its own.
    if (group === undefined && roles.indexOf("groupNumber") < 0 && inRuns(rows, c)) {
      roles[c] = "groupNumber";
      return;
    }
    if (group !== undefined && roles.indexOf("groupNumber") < 0 && at === changes(rows, group)) roles[c] = "groupNumber";
    else if (lesson !== undefined && roles.indexOf("lessonNumber") < 0 && at === changes(rows, lesson)) roles[c] = "lessonNumber";
  });

  const description = byHeader(
    textCols.filter((c) => roles[c] === "unused"),
    DESCRIPTION_WORDS,
  ).find((c) => DESCRIPTION_WORDS.test(header[c]!) || values[c]!.reduce((s, v) => s + v.length, 0) / values[c]!.length > 40);
  if (description !== undefined) roles[description] = "description";
  return roles;
}

/** A header as a word to put before a number: "part" → "Part", "unit_no" → "Unit". */
function noun(header: string): string {
  const word = header.replace(/[_-]+/g, " ").replace(/\b(?:no|num|number|id|#)\b/gi, "").trim().split(/\s+/)[0] ?? "";
  return word ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : "";
}

function labelled(noun: string, number: string, name: string): string {
  const num = [noun, number].filter(Boolean).join(" ");
  if (num && name) return `${num}: ${name}`;
  return num || name;
}

/** A row's resources: each resource column's cell, several in one cell split at ";". */
export function resourcesOf(row: readonly string[], roles: readonly CsvRole[]): string[] {
  return roles.flatMap((r, c) => (r === "resource" ? (row[c] ?? "").split(";").map((v) => v.trim()).filter(Boolean) : []));
}

export interface ReadCourse {
  outline: CourseOutline;
  lessons: number;
  /** Why the course can't be made as the roles stand: shown above Create, which waits for none. */
  problems: string[];
  /** What is left out, said on its row; `kept`: the row is still read. */
  skipped: { row: number; why: string; kept?: true }[];
}

/** The course as the roles read it: lessons in the CSV's order, grouped where the group changes. */
export function readCourse({ header, rows }: CsvTable, roles: readonly CsvRole[]): ReadCourse {
  const col = (role: CsvRole) => roles.indexOf(role);
  const problems: string[] = [];
  for (const role of ["group", "groupNumber", "lesson", "lessonNumber", "pages", "description", "kind", "due"] as const) {
    if (roles.filter((r) => r === role).length > 1) problems.push(`Only one column can be ${ROLE_LABELS[role]}.`);
  }
  const [g, gn, l, ln, d, p] = [col("group"), col("groupNumber"), col("lesson"), col("lessonNumber"), col("description"), col("pages")];
  if (l < 0) problems.push("Choose the column that names the lessons.");

  const [k, u] = [col("kind"), col("due")];
  const groups: CourseOutline["groups"] = [];
  const homework: CourseOutline["homework"] = [];
  const exams: CourseOutline["exams"] = [];
  const counts = new Map<string, number>();
  const skipped: ReadCourse["skipped"] = [];
  let lastKey: string | null = null;
  let lessons = 0;
  rows.forEach((row, i) => {
    const cell = (c: number) => (c >= 0 ? row[c]! : "");
    const title = cell(l);
    const what = k >= 0 ? rowKind(cell(k)) : "lesson";
    const due = dueIn(cell(u));
    if (u >= 0 && cell(u) && !due) skipped.push({ row: i + 2, why: `"${cell(u)}" isn't a date this reads: the row has none.`, kept: true });
    if (what !== "lesson") {
      // Named by its own cell, or by its kind and number.
      const word = cell(k) || (what === "exam" ? "Exam" : "Homework");
      // Numbered among those of its word: a midterm then a final are each the first.
      const number = (counts.set(word.toLowerCase(), (counts.get(word.toLowerCase()) ?? 0) + 1), counts.get(word.toLowerCase())!);
      const name = (title || `${word[0]!.toUpperCase()}${word.slice(1)}${/\d/.test(word) ? "" : ` ${number}`}`).slice(0, 200);
      const after = Math.max(0, lessons - 1);
      if (what === "exam") exams.push({ title: name, due, after });
      else homework.push({ title: name, due, after, description: cell(d).slice(0, 2000) || null, resources: resourcesOf(row, roles).filter((r) => r.length <= 2000).slice(0, MAX_RESOURCES) });
      return;
    }
    if (l >= 0 && title.length < 2) {
      skipped.push({ row: i + 2, why: title ? "A lesson name needs two letters or more: left out." : "No lesson name: left out." });
      return;
    }
    const groupTitle = labelled(gn >= 0 ? noun(header[gn]!) : "", cell(gn), cell(g)).slice(0, 120) || null;
    const key = `${cell(gn)}\u0000${cell(g)}`;
    if (key !== lastKey || !groups.length) groups.push({ title: groupTitle, lessons: [] });
    lastKey = key;
    const lessonRef = labelled(ln >= 0 ? noun(header[ln]!) : "", cell(ln), title);
    groups.at(-1)!.lessons.push({ title: title.slice(0, 120), ref: [groupTitle, lessonRef].filter(Boolean).join(", ").slice(0, 200), description: cell(d).slice(0, 500) || null, resources: resourcesOf(row, roles).filter((r) => r.length <= 2000).slice(0, MAX_RESOURCES), pages: pagesIn(cell(p)), due });
    lessons++;
  });
  if (homework.length > MAX_ROWS || exams.length > MAX_ROWS) problems.push(`A course holds up to ${MAX_ROWS} homework rows and ${MAX_ROWS} exam rows.`);
  if (l >= 0) {
    // A goal's lessons each have their own name (the roadmap is kept by them).
    // Said once a name, and not while a column's role is wrong (that comes first).
    const seen = new Set<string>(), named = new Set<string>();
    for (const title of groups.flatMap((g) => g.lessons.map((x) => x.title))) {
      const k = title.toLowerCase();
      if (seen.has(k)) named.add(title);
      seen.add(k);
    }
    if (!problems.length) for (const title of named) problems.push(`Two lessons are named "${title}": give each its own name in the CSV.`);
    if (lessons < MIN_LESSONS) problems.push(`A course needs at least ${MIN_LESSONS} lessons; this has ${lessons}.`);
    if (lessons > MAX_LESSONS) problems.push(`A roadmap holds up to ${MAX_LESSONS} lessons; this has ${lessons}. Split the CSV into two goals.`);
    if (groups.length > MAX_GROUPS) problems.push(`A roadmap holds up to ${MAX_GROUPS} groups; this has ${groups.length}.`);
  }
  return { outline: { groups, homework, exams }, lessons, problems, skipped };
}

/** A cell's file name as it is matched to a file chosen with the CSV (SC2c): without its folder, in lower case, as the gateway matches it. Null for a link. */
export function fileKey(address: string): string | null {
  if (/^https?:\/\//i.test(address.trim())) return null;
  return address.trim().split(/[\\/]/).pop()!.trim().toLowerCase() || null;
}

/**
 * The files chosen with a course's CSV, matched to the file names its rows give (SC2c): each named file once (a
 * textbook named on several rows is kept once, for each of them), the files no row names (not kept), and the names
 * no file was chosen for (added on the course's page, with Add the file).
 */
export function matchCourseFiles<F extends { name: string }>(outline: CourseOutline, files: readonly F[]): { matched: F[]; unnamed: F[]; missing: string[] } {
  const named = new Map<string, string>();
  for (const { resources } of [...outline.groups.flatMap((g) => g.lessons), ...outline.homework]) for (const r of resources) {
    const key = fileKey(r);
    if (key && !named.has(key)) named.set(key, r.trim().split(/[\\/]/).pop()!.trim());
  }
  const byKey = new Map<string, F>();
  const unnamed: F[] = [];
  for (const f of files) {
    const key = fileKey(f.name)!;
    if (named.has(key)) byKey.set(key, f);
    else unnamed.push(f);
  }
  return { matched: [...byKey.values()], unnamed, missing: [...named].filter(([k]) => !byKey.has(k)).map(([, name]) => name) };
}
