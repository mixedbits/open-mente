import { bandOf, gradeLabel } from "../learner/band.ts";
import { StateError, type Store, type WorksheetRow } from "../state/store.ts";
import { HttpError } from "./http.ts";
import { publicItem } from "./practice.ts";

/** How many problems a worksheet may have, and over how many concepts. */
export const WORKSHEET_MAX = 20;
export const WORKSHEET_CONCEPTS_MAX = 6;
/** How many problems a writer is asked for in one go. */
export const WRITE_AT_ONCE = 8;

export function toHttp(err: unknown): never {
  if (err instanceof StateError) throw new HttpError(err.code === "not_found" ? 404 : 409, err.code, err.message);
  throw err;
}

/** What the page shows of a worksheet: its problems as the practice page shows them (answers only once attempted), and how far it is done. */
export function view(store: Store, w: WorksheetRow) {
  const goal = store.getGoal(w.goalId);
  const rows = w.itemIds.map((id) => store.item(id));
  const titles = new Map(store.concepts(goal.id).map((c) => [c.id, c.title]));
  const first = rows.map((r) => r.attempts[0]);
  return {
    id: w.id,
    code: w.code,
    title: w.title,
    /** What its header says besides the title (WH1), and the grade note it can show. */
    header: w.header,
    gradeNote: gradeNote(goal),
    /** How many problems were asked for, when the checker let fewer through. */
    ...(w.asked && w.asked > w.itemIds.length ? { asked: w.asked } : {}),
    createdAt: w.createdAt,
    goal: { slug: goal.slug, statement: goal.statement },
    // The age band the page is laid out for (D101): the goal's grade as it is now.
    band: bandOf(goal.audienceGrade)?.id ?? null,
    concepts: [...new Set(rows.map((r) => r.conceptId))].map((id) => ({ id, title: titles.get(id) ?? "" })),
    items: rows.map((r) => ({ ...publicItem(r), concept: titles.get(r.conceptId) ?? "" })),
    // By first answers: the ones that count. A solution looked at before answering counts as not right.
    result: { problems: rows.length, answered: first.filter(Boolean).length, right: first.filter((a) => a?.kind === "answer" && a.correct).length },
  };
}

/** The note a worksheet's header can carry of whom it is written for: "Written for grade 4 (ages 9–10)"; null without a grade. */
export function gradeNote(goal: { audienceGrade?: Parameters<typeof gradeLabel>[0] | null }): string | null {
  if (!goal.audienceGrade) return null;
  const band = bandOf(goal.audienceGrade);
  return `Written for ${gradeLabel(goal.audienceGrade)}${band ? ` (ages ${band.ages})` : ""}`;
}

/** `count` problems over the concepts, as evenly as they go: the first concepts get the extra ones. */
export function shareOut(count: number, concepts: number): number[] {
  return Array.from({ length: concepts }, (_, i) => Math.floor(count / concepts) + (i < count % concepts ? 1 : 0));
}
