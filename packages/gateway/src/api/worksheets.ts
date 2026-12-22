import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { loadConfig, openmenteHome } from "../config.ts";
import { readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { goalDir } from "../workspace/write.ts";
import { HEADER_FIELD_CHARS, HEADER_FIELDS_MAX, HEADER_LINE_CHARS, type Goal, type WorksheetRow } from "../state/store.ts";
import { estimateWorksheet, quickEstimate } from "../usage/features.ts";
import { writeGoalWorkspace } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import type { PracticeDeps } from "./practice.ts";
import type { PracticeContext } from "./practice-shared.ts";
import { makeWorksheet } from "./worksheet-make.ts";
import { worksheetAsPdf } from "./worksheet-pdf.ts";
import { shareOut, toHttp, view, WORKSHEET_CONCEPTS_MAX, WORKSHEET_MAX, WRITE_AT_ONCE } from "./worksheet-shared.ts";

// The worksheet routes, one function each: the short ones here, and
//   worksheet-make.ts    writing a new worksheet
//   worksheet-pdf.ts     the worksheet as a PDF
//   worksheet-shared.ts  what they share (re-exported here)
export { shareOut, WORKSHEET_CONCEPTS_MAX, WORKSHEET_MAX } from "./worksheet-shared.ts";

const MarksSchema = z.strictObject({
  marks: z.array(z.strictObject({ itemId: z.string().min(1).max(64), mark: z.enum(["right", "partly", "wrong"]) })).min(1).max(WORKSHEET_MAX),
});
type PaperMark = z.infer<typeof MarksSchema>["marks"][number];

/** A mark given by hand as a score: right 100%, partly 50%, wrong 0%. */
function markScore(mark: PaperMark["mark"]): number {
  if (mark === "right") return 1;
  if (mark === "partly") return 0.5;
  return 0;
}

/** A mark given by hand, in the words kept with the answer. */
function markWords(mark: PaperMark["mark"]): string {
  if (mark === "right") return "right";
  if (mark === "partly") return "partly right";
  return "not right";
}

/** Record each mark as its problem's answer, one mark a problem, and note it in the journal. All of them or none. */
function recordMarks({ store }: PracticeContext, w: WorksheetRow, marks: PaperMark[]): { recorded: number; skipped: number } {
  let recorded = 0;
  let skipped = 0;
  store.db.tx(() => {
    for (const m of new Map(marks.map((x) => [x.itemId, x])).values()) {
      const item = store.item(m.itemId);
      if (item.examOpen) throw new HttpError(409, "conflict", "A problem of an exam that is open can't be marked by hand.");
      if (item.attempts.length > 0) {
        skipped++;
        continue;
      }
      store.recordAttempt(m.itemId, { kind: "answer", response: null, score: markScore(m.mark), correct: m.mark === "right", feedback: `Marked by hand from paper: ${markWords(m.mark)}.`, grader: "deterministic", byHand: true });
      recorded++;
    }
    if (recorded) store.addJournal(w.goalId, "practice", `Worksheet "${w.title}": ${recorded} result${recorded === 1 ? "" : "s"} entered from paper (marked by hand).`);
  });
  return { recorded, skipped };
}

/**
 * `POST /api/worksheets/:id/marks`. Results from paper (WS3): the worksheet was done on paper and marked by hand;
 * each mark is recorded as that problem's answer (right 100%, partly 50%, wrong 0%) and counts as an answer checked
 * by code does, labelled "marked by hand". Only a problem not answered yet takes a mark: the first answer is the
 * one that counts. No model is called.
 */
async function enterPaperMarks(ctx: PracticeContext, worksheetId: string): Promise<void> {
  const { store, home, req, res } = ctx;
  const body = MarksSchema.parse(await readJsonBody(req));
  try {
    const w = store.worksheet(worksheetId);
    const onSheet = new Set(w.itemIds);
    const stray = body.marks.find((m) => !onSheet.has(m.itemId));
    if (stray) throw new HttpError(404, "not_found", "A problem of these results isn't on this worksheet.");
    const { recorded, skipped } = recordMarks(ctx, w, body.marks);
    await writeGoalWorkspace(store, home, w.goalId);
    sendJson(res, 200, { worksheet: view(store, store.worksheet(w.id)), recorded, skipped });
  } catch (err) {
    toHttp(err);
  }
}

/** Delete a worksheet, and the PDFs saved of it. */
async function deleteWorksheet({ store, home, res }: PracticeContext, w: WorksheetRow): Promise<void> {
  store.deleteWorksheet(w.id);
  // Its PDFs go too (WS7): each saved one is named "<title>-<code>.pdf" in the goal's worksheets folder.
  const dir = join(goalDir(home, store.getGoal(w.goalId).slug), "worksheets");
  const saved = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(saved.filter((f) => f.endsWith(`-${w.code}.pdf`)).map((f) => unlink(join(dir, f)).catch(() => {})));
  await writeGoalWorkspace(store, home, w.goalId);
  sendJson(res, 200, { ok: true });
}

/** What changing a worksheet's header sends (WH1): its title, the header, and whether new worksheets start with it. */
const HeaderSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  header: z.strictObject({
    instructions: z.string().max(HEADER_LINE_CHARS).nullable(),
    byline: z.string().max(HEADER_LINE_CHARS).nullable(),
    fields: z.array(z.string().max(HEADER_FIELD_CHARS)).max(HEADER_FIELDS_MAX),
    showGrade: z.boolean(),
  }),
  asDefault: z.boolean().optional(),
});

/** `PATCH /api/worksheets/:id`: its title and header changed (WH1). Nothing is asked of a model. */
async function changeHeader(ctx: PracticeContext, w: WorksheetRow): Promise<void> {
  const body = HeaderSchema.parse(await readJsonBody(ctx.req));
  const changed = ctx.store.setWorksheetHeader(w.id, body.title, body.header, body.asDefault ?? false);
  sendJson(ctx.res, 200, { worksheet: view(ctx.store, changed) });
}

/** `GET`, `PATCH` or `DELETE /api/worksheets/:id`: one worksheet, shown, its header changed, or deleted. False for any other method. */
async function showOrDeleteWorksheet(ctx: PracticeContext, worksheetId: string, method: string): Promise<boolean> {
  try {
    const w = ctx.store.worksheet(worksheetId);
    if (method === "GET") {
      sendJson(ctx.res, 200, { worksheet: view(ctx.store, w) });
      return true;
    }
    if (method === "DELETE") {
      await deleteWorksheet(ctx, w);
      return true;
    }
    if (method === "PATCH") {
      await changeHeader(ctx, w);
      return true;
    }
  } catch (err) {
    toHttp(err);
  }
  return false;
}

/** `GET …/worksheets/estimate?concepts=N&count=M` — what making one would take (shown on its button, D56). */
async function sendMakeEstimate({ deps, store, home, req, res }: PracticeContext, goal: Goal): Promise<void> {
  const query = new URL(req.url ?? "", "http://x").searchParams;
  const concepts = Math.min(WORKSHEET_CONCEPTS_MAX, Math.max(1, Number(query.get("concepts")) || 1));
  const count = Math.min(WORKSHEET_MAX, Math.max(concepts, Number(query.get("count")) || 10));
  // How many times a writer is asked: each concept's share, a few at a time.
  const writes = shareOut(count, concepts).reduce((n, share) => n + Math.ceil(share / WRITE_AT_ONCE), 0);
  const estimate = await quickEstimate(async () => {
    const config = await loadConfig(home);
    if (!config.models.primary) return null;
    return estimateWorksheet({ db: store.db, config, goalId: goal.id, openrouter: deps.openrouterPrices }, writes);
  });
  sendJson(res, 200, { estimate });
}

/** `/api/goals/:slug/worksheets` and `…/worksheets/estimate`: a goal's worksheets listed, one made, or what making one would take. */
async function worksheetsOfGoal(ctx: PracticeContext, slug: string, estimate: boolean, method: string): Promise<boolean> {
  let goal: Goal;
  try {
    goal = ctx.store.getGoal(slug);
  } catch (err) {
    toHttp(err);
  }
  if (estimate) {
    if (method !== "GET") return false;
    await sendMakeEstimate(ctx, goal);
    return true;
  }
  if (method === "GET") {
    sendJson(ctx.res, 200, { worksheets: ctx.store.worksheets(goal.id) });
    return true;
  }
  if (method !== "POST") return false;
  await makeWorksheet(ctx, goal);
  return true;
}

/** `/api/goals/:slug/worksheets[...]` and `/api/worksheets/:id`. Returns false if the route isn't ours. */
export async function handleWorksheets(deps: PracticeDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/worksheets(\/estimate)?$/.exec(path);
  const one = /^\/api\/worksheets\/([A-Za-z0-9-]+)$/.exec(path);
  const pdf = /^\/api\/worksheets\/([A-Za-z0-9-]+)\/pdf$/.exec(path);
  const marks = /^\/api\/worksheets\/([A-Za-z0-9-]+)\/marks$/.exec(path);
  if (!ofGoal && !one && !pdf && !marks) return false;
  if (!deps.store) throw new HttpError(503, "state_unavailable", "Learner state isn't available.");
  const ctx: PracticeContext = { deps, store: deps.store, home: deps.home ?? openmenteHome(), req, res };
  const method = req.method ?? "GET";

  if (marks) {
    if (method !== "POST") return false;
    await enterPaperMarks(ctx, marks[1]!);
    return true;
  }
  if (pdf) {
    if (method !== "GET" && method !== "POST") return false;
    await worksheetAsPdf(ctx, pdf[1]!, method);
    return true;
  }
  if (one) return showOrDeleteWorksheet(ctx, one[1]!, method);
  return worksheetsOfGoal(ctx, ofGoal![1]!, !!ofGoal![2], method);
}
