import { z } from "zod";
import type { Goal, Profile } from "../state/store.ts";
import { fieldsIn } from "./relevant.ts";
import { DraftSchema, draftStudyHours, validateDraft, type Draft, type ConceptDraft } from "./draft.ts";
import { timeFit, type TimeFit } from "./timefit.ts";

/**
 * A course given as a CSV (SC1, D168): the page reads its rows and sends them as an outline, and code makes the
 * draft roadmap from it, with no model. Each lesson is a concept, in the CSV's order; each group a milestone.
 * The learner reviews and approves it as any draft.
 */

const MAX_LESSONS = 60;

export const OutlineSchema = z
  .strictObject({
    groups: z
      .array(
        z.strictObject({
          title: z.string().trim().max(120).nullable(),
          lessons: z
            .array(
              z.strictObject({
                title: z.string().trim().min(2).max(120),
                ref: z.string().trim().max(200),
                description: z.string().trim().max(500).nullable(),
                /** Its row's links and file names (SC2a), kept to download once the roadmap is approved. */
                resources: z.array(z.string().trim().min(1).max(2000)).max(8).default([]),
                /** Its row's pages ("12–30", "7"), which of its PDF's pages the lesson reads (SC2b). */
                pages: z.string().trim().regex(/^\d{1,5}(?:–\d{1,5})?$/).nullable().default(null),
              }),
            )
            .min(1),
        }),
      )
      .min(1)
      .max(16),
  })
  .refine((o) => count(o) >= 3, "A course needs at least 3 lessons.")
  // A goal's concepts each have their own name (the database keeps them so).
  .refine((o) => new Set(o.groups.flatMap((g) => g.lessons.map((l) => l.title.toLowerCase()))).size === count(o), "Each lesson needs its own name.")
  .refine((o) => count(o) <= MAX_LESSONS, `A roadmap holds up to ${MAX_LESSONS} lessons.`);

export type Outline = z.infer<typeof OutlineSchema>;

function count(o: { groups: { lessons: unknown[] }[] }): number {
  return o.groups.reduce((n, g) => n + g.lessons.length, 0);
}

/** A lesson's study time until the learner's own pace is known: no model read the course to estimate it. */
export const LESSON_HOURS = 3;

/** The practice pack each field's lessons use; a field with none of its own uses the general one. */
const PACK_OF_FIELD: Record<string, ConceptDraft["pack"]> = {
  Mathematics: "math",
  Physics: "science",
  Chemistry: "science",
  Biology: "science",
  Programming: "programming",
  History: "history",
  Writing: "writing",
  Art: "visual-art",
};

/** A lesson's pack, from the words of its own name and description, else from the goal's. */
function packOf(text: string, goalPack: ConceptDraft["pack"]): ConceptDraft["pack"] {
  const field = fieldsIn(text).find((f) => PACK_OF_FIELD[f]);
  return field ? PACK_OF_FIELD[field]! : goalPack;
}

function keyOf(title: string, i: number): string {
  const slug = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `l${i + 1}${slug ? `-${slug}` : ""}`.slice(0, 48).replace(/-$/, "");
}

/** The roadmap the outline lays out, made by code. */
export function draftFromOutline(outline: Outline, goal: Goal): Draft {
  const goalPack = packOf([goal.statement, goal.why].filter(Boolean).join("\n"), "general");
  let i = 0;
  const groups = outline.groups.map((g, gi) => ({
    // A milestone's title has two letters or more ("A" is a group the CSV names, but too short to stand alone).
    title: g.title && g.title.length >= 2 ? g.title : outline.groups.length === 1 ? "The course" : `Group ${gi + 1}`,
    lessons: g.lessons.map((l): ConceptDraft => {
      const key = keyOf(l.title, i++);
      return {
        key,
        title: l.title,
        // A description as short as "TBD" or "n/a" says nothing about mastering it.
        masteryCriteria: l.description && l.description.length >= 5 ? l.description : `Explain and use the ideas of "${l.title}" as the course teaches them.`,
        estHours: LESSON_HOURS,
        pack: packOf(`${l.title}\n${l.description ?? ""}`, goalPack),
        kind: "knowledge",
        prereqs: [],
        anchorRef: l.ref || l.title,
      };
    }),
  }));
  const lessons = groups.flatMap((g) => g.lessons);
  const draft = DraftSchema.parse({
    summary: `Your course as your CSV lays it out: ${lessons.length} lessons in ${groups.length === 1 ? "one group" : `${groups.length} groups`}, in its order.`,
    capstone: {
      description: "Finish the course as your CSV lays it out: every lesson, and the checkpoint closing each group.",
      rubric: ["Every lesson's check passed", "Each group's checkpoint passed at 80% or more"],
    },
    concepts: lessons,
    milestones: groups.map((g) => ({
      title: g.title,
      conceptKeys: g.lessons.map((l) => l.key),
      checkpoint: `The lessons of ${g.title}: ${g.lessons.map((l) => l.title).join(", ")}.`.slice(0, 600),
    })),
    assumptions: [
      `Each lesson is estimated at ${LESSON_HOURS} hours: no model read the course to estimate it.`,
      "Lessons are in the CSV's order, and none is marked as needing another.",
    ],
  });
  // Code made it, so these hold; checked all the same, as a planner's draft is.
  const problems = validateDraft(draft);
  if (problems.length) throw new Error(`The CSV's roadmap doesn't hold: ${problems.join(" ")}`);
  return draft;
}

/** Each lesson's pages, where its row gives them, by its concept's key (SC2b). */
export function outlinePages(outline: Outline, draft: Draft): Record<string, string> {
  const lessons = outline.groups.flatMap((g) => g.lessons);
  const out: Record<string, string> = {};
  draft.concepts.forEach((c, i) => {
    if (lessons[i]?.pages) out[c.key] = lessons[i]!.pages!;
  });
  return out;
}

/** Each lesson's resources, by the key its concept has in the draft made from the same outline. */
export function outlineResources(outline: Outline, draft: Draft): Record<string, string[]> {
  const lessons = outline.groups.flatMap((g) => g.lessons);
  const out: Record<string, string[]> = {};
  draft.concepts.forEach((c, i) => {
    if (lessons[i]?.resources.length) out[c.key] = lessons[i]!.resources;
  });
  return out;
}

/** The draft's fit to the learner's week and deadline, as the planner's is worked out. */
export function outlineTimeFit(draft: Draft, goal: Goal, profile: Profile | null): TimeFit {
  const profileWeeklyHours = (profile?.slots ?? []).reduce((s, x) => s + x.minutes, 0) / 60;
  return timeFit({ studyHours: draftStudyHours(draft.concepts), weeklyHours: goal.weeklyHours, deadline: goal.deadline, profileWeeklyHours });
}
