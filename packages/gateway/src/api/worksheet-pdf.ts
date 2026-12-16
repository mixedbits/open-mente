import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bandOf, gradeLabel } from "../learner/band.ts";
import { worksheetPdf } from "../worksheet/pdf.ts";
import type { Sheet } from "../worksheet/sheet.ts";
import { goalDir } from "../workspace/write.ts";
import { practicePack } from "../packs/registry.ts";
import type { BaseItem } from "../packs/types.ts";
import type { Goal, Store, WorksheetRow } from "../state/store.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { displayPath, revealInFileManager } from "./learner.ts";
import type { PracticeContext } from "./practice-shared.ts";
import { toHttp } from "./worksheet-shared.ts";

type Pack = NonNullable<ReturnType<typeof practicePack>>;
type MadePdf = Awaited<ReturnType<typeof worksheetPdf>>;

/** Kinds of problem answered in writing and graded against a rubric: their key is the model answer. */
const WRITTEN = new Set(["short", "essay", "revise", "analysis", "task"]);

/** A problem's line in the answer key. */
function answerKey(pack: Pack, item: BaseItem, type: string, reveal: { correctIndex?: number }): string {
  // Multiple choice: which option.
  if (type === "choice" && typeof reveal.correctIndex === "number") return String(reveal.correctIndex);
  // Written work: the model answer alone (what a grader is given also repeats the passage).
  if (WRITTEN.has(type)) return item.solution;
  // Else what is checked against.
  return pack.expectedText(item);
}

/** One problem as it goes on paper: as the learner is shown it (never its answer), and its answer for the key. */
function sheetItem(store: Store, id: string): Sheet["items"][number] {
  const row = store.item(id);
  const pack = practicePack(row.pack);
  if (!pack) return { type: row.type, prompt: String((row.body as BaseItem).prompt ?? ""), key: "" };
  const item = pack.schema.parse(row.body);
  const shown = pack.publicView(item) as { type: string; prompt: string; options?: string[]; events?: string[]; starter?: string; passage?: string; reactants?: string[]; products?: string[]; minWords?: number; maxWords?: number };
  const reveal = pack.revealView(item) as { correctIndex?: number };
  // A question about a picture: the picture is in the app (the PDF has text and math only).
  const about = row.type === "identify" || row.type === "analysis" ? "\n\n*The picture for this question is on the worksheet's page in the app.*" : "";
  return {
    type: shown.type,
    prompt: `${shown.prompt}${about}`,
    options: shown.options,
    events: shown.events,
    starter: shown.starter,
    passage: shown.passage,
    reactants: shown.reactants,
    products: shown.products,
    minWords: shown.minWords,
    maxWords: shown.maxWords,
    key: answerKey(pack, item, shown.type, reveal),
  };
}

/** The worksheet as it goes on paper: each problem as the learner is shown it (never its answer), and the answers for the key. */
function sheetOf(store: Store, w: WorksheetRow): Sheet {
  const goal = store.getGoal(w.goalId);
  const items = w.itemIds.map((id) => sheetItem(store, id));
  return { title: w.title, code: w.code, header: w.header, gradeLabel: goal.audienceGrade ? gradeLabel(goal.audienceGrade) : null, band: bandOf(goal.audienceGrade)?.id ?? null, language: goal.language, items };
}

/** The PDF's file name: "<title>-<code>.pdf". */
function pdfFileName(w: WorksheetRow): string {
  // Letters and digits of the title (a title in another script has none: then it is just "worksheet"), and the sheet's code.
  const stem = w.title.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 60);
  return `${stem || "worksheet"}-${w.code}.pdf`;
}

/** Typeset the worksheet. */
async function makePdf(sheet: Sheet): Promise<MadePdf> {
  try {
    return await worksheetPdf(sheet);
  } catch (err) {
    console.error("[gateway] worksheet PDF failed", err);
    throw new HttpError(500, "pdf_failed", "The PDF couldn't be made.");
  }
}

/** Save the PDF in the goal's folder, under worksheets/, and show that folder in the file manager. */
async function savePdf({ deps, home, req, res }: PracticeContext, goal: Goal, name: string, made: MadePdf): Promise<void> {
  await readJsonBody(req);
  const dir = join(goalDir(home, goal.slug), "worksheets");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, name), made.pdf, { mode: 0o600 });
  // Best effort: the file is saved whether or not the folder could be shown.
  const shown = await (deps.reveal ?? revealInFileManager)(dir).then(() => true, () => false);
  sendJson(res, 200, { file: name, folder: displayPath(dir), shown, plainMath: made.plainMath });
}

/**
 * The worksheet as a PDF (WS2): typeset by the gateway, never printed from the window. GET: the file itself.
 * POST: saved in the goal's folder, under worksheets/, and that folder shown in the file manager (a download
 * from the app's own window has nowhere to go). No model is called.
 */
export async function worksheetAsPdf(ctx: PracticeContext, worksheetId: string, method: "GET" | "POST"): Promise<void> {
  const { store, res } = ctx;
  let w: WorksheetRow;
  let goal: Goal;
  let sheet: Sheet;
  try {
    w = store.worksheet(worksheetId);
    goal = store.getGoal(w.goalId);
    sheet = sheetOf(store, w);
  } catch (err) {
    toHttp(err);
  }
  const made = await makePdf(sheet);
  const name = pdfFileName(w);
  if (method === "POST") {
    await savePdf(ctx, goal, name, made);
    return;
  }
  res.writeHead(200, { "content-type": "application/pdf", "content-length": made.pdf.length, "content-disposition": `inline; filename="${name}"`, "cache-control": "no-store" });
  res.end(made.pdf);
}
