import { gradeNumber, schoolGrade } from "../learner/band.ts";
import type { Grade } from "../state/store-types.ts";

/**
 * Fields and ladders (K1, DESIGN §13a). Standing is a rung on a ladder people already recognise,
 * not a score: "a talented high-school student" vs "a PhD". Ladders and fields are fixed here, in
 * code; only subfields and rung syllabi come from a model.
 */
export const FIELDS = [
  "Mathematics",
  "Physics",
  "Chemistry",
  "Biology",
  "Programming",
  "History",
  "Art",
  "Writing",
  "Languages",
  "Music",
  "Economics",
  "General",
] as const;
export type Field = (typeof FIELDS)[number];

export interface Rung {
  name: string;
  /** What the rung means in general; the subfield's own capability statement comes from its syllabus. */
  meaning: string;
  /** Someone on this rung, where its name is a stage and not a person ("middle-school student"). */
  person?: string;
}

export interface Ladder {
  id: LadderId;
  name: string;
  rungs: Rung[];
}

export const LADDERS = {
  academic: {
    id: "academic",
    name: "Academic",
    rungs: [
      { name: "Elementary school", meaning: "has learned what elementary school teaches of it (kindergarten to grade 5)", person: "elementary-school student" },
      { name: "Middle school", meaning: "has learned what middle school teaches of it (grades 6 to 8)", person: "middle-school student" },
      { name: "High school", meaning: "has taken the high-school course", person: "high-school student" },
      { name: "Advanced high school", meaning: "AP / olympiad track: beyond the standard course, solves harder problems", person: "talented high-school student" },
      { name: "Undergraduate", meaning: "has taken the first university course in it" },
      { name: "Undergraduate major", meaning: "what a graduating major in the field knows and can do" },
      { name: "Graduate student", meaning: "past the qualifying exams: graduate courses, reads current literature with effort" },
      { name: "Researcher", meaning: "PhD level: works at the frontier, produces original results" },
    ],
  },
  cefr: {
    id: "cefr",
    name: "CEFR",
    rungs: [
      { name: "A1 Beginner", meaning: "understands and uses familiar everyday expressions" },
      { name: "A2 Elementary", meaning: "handles simple, routine exchanges on familiar topics" },
      { name: "B1 Intermediate", meaning: "deals with most travel situations; describes experiences and plans" },
      { name: "B2 Upper intermediate", meaning: "interacts fluently with native speakers; understands complex texts" },
      { name: "C1 Advanced", meaning: "uses the language flexibly for social, academic and professional purposes" },
      { name: "C2 Proficient", meaning: "understands virtually everything; expresses fine shades of meaning" },
    ],
  },
  music: {
    id: "music",
    name: "Graded exams",
    rungs: [
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((g) => ({
        name: `Grade ${g}`,
        meaning: g <= 3 ? "early-stage graded exam level" : g <= 5 ? "intermediate graded exam level" : "advanced graded exam level",
      })),
      { name: "Diploma", meaning: "performance diploma: professional-standard technique and interpretation" },
    ],
  },
  engineering: {
    id: "engineering",
    name: "Engineering",
    rungs: [
      { name: "Learner", meaning: "writes small programs with guidance" },
      { name: "Intern", meaning: "completes well-defined tasks in an existing codebase" },
      { name: "Junior engineer", meaning: "ships features independently with review" },
      { name: "Mid-level engineer", meaning: "owns components; makes sound design choices" },
      { name: "Senior engineer", meaning: "designs systems, leads technical decisions, mentors" },
    ],
  },
  practical: {
    id: "practical",
    name: "Practice",
    rungs: [
      { name: "Beginner", meaning: "does it with guidance and effort" },
      { name: "Practitioner", meaning: "does it reliably on their own" },
      { name: "Professional", meaning: "does it to a standard others pay for" },
      { name: "Master", meaning: "sets the standard; teaches and innovates" },
    ],
  },
} as const satisfies Record<string, { id: string; name: string; rungs: Rung[] }>;
export type LadderId = keyof typeof LADDERS;

export function ladder(id: string): Ladder {
  return (LADDERS as Record<string, Ladder>)[id] ?? LADDERS.academic;
}

/** The academic rungs a learner's grade can start them on (D132), as positions on that ladder. */
const ELEMENTARY = 0;
const MIDDLE = 1;
const HIGH_SCHOOL = 2;

/**
 * The rung a learner's ladder starts at (D132): their school stage on the academic ladder, the first rung
 * on any other. It is where they start, never a rung they hold. High school without a grade, or past school.
 */
export function ladderStart(ladderId: string, grade: Grade | null | undefined): number {
  if (ladder(ladderId).id !== "academic") return 0;
  const school = schoolGrade(grade);
  if (!school) return HIGH_SCHOOL;
  const n = gradeNumber(school);
  if (n <= 5) return ELEMENTARY;
  if (n <= 8) return MIDDLE;
  return HIGH_SCHOOL;
}

/** Whether a ladder starts below high school: its learner is in kindergarten to grade 8, and the ladder is academic. */
export const startsBelowHighSchool = (ladderId: string, start: number): boolean => ladder(ladderId).id === "academic" && start < HIGH_SCHOOL;

/**
 * Which ladder a new subfield uses: Languages → CEFR, Music → graded exams, Programming →
 * engineering; practical skills when its concepts are all skills and they come from a skill goal or
 * have no academic field (General); otherwise academic. A maths subfield whose concepts happen to be
 * tagged as skills stays academic.
 */
export function ladderFor(field: Field, kinds: readonly ("knowledge" | "skill")[], skillGoal = false): LadderId {
  if (field === "Languages") return "cefr";
  if (field === "Music") return "music";
  if (field === "Programming") return "engineering";
  if ((skillGoal || field === "General") && kinds.length > 0 && kinds.every((k) => k === "skill")) return "practical";
  return "academic";
}
