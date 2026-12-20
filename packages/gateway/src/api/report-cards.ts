import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { openmenteHome } from "../config.ts";
import { recalibrateReportCard, reportCards, type StoredReportCard } from "../goal/report-card.ts";
import { bandOf } from "../learner/band.ts";
import { StateError, type Goal, type Store } from "../state/store.ts";
import { documentPdf } from "../worksheet/pdf.ts";
import type { DocumentBlock, PrintDocument } from "../worksheet/document.ts";
import { goalDir } from "../workspace/write.ts";
import { HttpError, readJsonBody, sendJson } from "./http.ts";
import { displayPath, revealInFileManager, type LearnerDeps } from "./learner.ts";

const text = (max: number) => z.string().max(max);

/** A card's text as the page words it (the same lines as on screen), to be set on paper. */
const PdfSchema = z.strictObject({
  /** Which pass of the milestone the card is about (a milestone passed again has a card for each). */
  passedAt: text(40),
  blocks: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("heading"), text: text(300) }),
        z.strictObject({ kind: z.literal("paragraph"), text: text(20_000), muted: z.boolean().optional() }),
        z.strictObject({ kind: z.literal("list"), items: z.array(text(1000)).max(2000) }),
        z.strictObject({ kind: z.literal("table"), head: z.array(text(100)).min(1).max(6), rows: z.array(z.array(text(400)).max(6)).max(500) }),
      ]),
    )
    .max(60),
  // (However many mix-ups a card lists, the body's size bounds it.)
});

/** Letters and digits of a name, for a file's name ("Límites al infinito" → "limites-al-infinito"); empty in another script. */
const stemOf = (name: string): string =>
  name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50);

/**
 * "report-card-<milestone>-<learner>-<day passed>.pdf", by its learner's name if they have one. A milestone named in
 * another script is named by its id, so no two milestones' cards, nor two passes of one, are saved over each other.
 */
function pdfFileName({ milestoneId, card }: StoredReportCard): string {
  const milestone = stemOf(card.milestoneTitle) || `milestone-${stemOf(milestoneId).slice(0, 8)}`;
  const parts = ["report-card", milestone, card.learnerName ? stemOf(card.learnerName) : "", card.passedAt.slice(0, 10)].filter(Boolean);
  return `${parts.join("-")}.pdf`;
}

/** The milestone's name at the foot of every page, cut to stay clear of the page's number. */
const FOOTER_TITLE = 60;
const footerTitle = (title: string): string => (title.length > FOOTER_TITLE ? `${title.slice(0, FOOTER_TITLE - 1)}…` : title);

/** The card on paper: its title, whose it is, and the page's text. */
function printDocument(goal: Goal, stored: StoredReportCard, blocks: DocumentBlock[]): PrintDocument {
  const { card } = stored;
  const byline = [card.learnerName, card.goalStatement].filter(Boolean).join(" · ");
  // The card is worded in the app's English (only its names are in the goal's language): laid out and read as English.
  return { title: `Report card: ${card.milestoneTitle}`, byline, footer: `Report card · ${footerTitle(card.milestoneTitle)}`, band: bandOf(goal.audienceGrade)?.id ?? null, language: "en", blocks };
}

/**
 * `POST /api/goals/:slug/report-cards/:milestoneId/pdf`: a report card as a PDF (GI6b), laid out as worksheets are,
 * saved in the goal's folder under report-cards/, and that folder shown in the file manager. The page sends the
 * card's text as it words it on screen; the title and whose it is come from the card kept here. No model is called.
 */
async function saveCardPdf(deps: LearnerDeps & { store: Store }, req: IncomingMessage, res: ServerResponse, slug: string, milestoneId: string): Promise<void> {
  const body = PdfSchema.parse(await readJsonBody(req, 400_000));
  const goal = deps.store.getGoal(slug);
  const stored = reportCards(deps.store, goal).find((c) => c.milestoneId === milestoneId && c.card.passedAt === body.passedAt);
  if (!stored) throw new HttpError(404, "not_found", "There is no such report card.");
  let pdf: Buffer;
  try {
    pdf = (await documentPdf(printDocument(goal, stored, body.blocks))).pdf;
  } catch (err) {
    console.error("[gateway] report card PDF failed", err);
    throw new HttpError(500, "pdf_failed", "The PDF couldn't be made.");
  }
  const dir = join(goalDir(deps.home ?? openmenteHome(), goal.slug), "report-cards");
  const name = pdfFileName(stored);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, name), pdf, { mode: 0o600 });
  // Best effort: the file is saved whether or not the folder could be shown.
  const shown = await (deps.reveal ?? revealInFileManager)(dir).then(() => true, () => false);
  sendJson(res, 200, { file: name, folder: displayPath(dir), shown });
}

/**
 * `POST /api/goals/:slug/report-cards/:milestoneId/recalibrate` { passedAt }: the milestone's current card built again
 * under today's grading, from the work recorded by its pass (`recalibrateReportCard`). No model is called.
 */
async function recalibrateCard(store: Store, req: IncomingMessage, res: ServerResponse, slug: string, milestoneId: string): Promise<void> {
  const body = (await readJsonBody(req)) as { passedAt?: unknown } | null;
  if (typeof body?.passedAt !== "string") throw new HttpError(400, "bad_request", "Say which pass's card to recalibrate.");
  const stored = recalibrateReportCard(store, store.getGoal(slug), milestoneId, body.passedAt);
  if (!stored) throw new HttpError(409, "not_current", "Only the current report card can be recalibrated.");
  sendJson(res, 200, { card: stored });
}

/**
 * `GET /api/goals/:slug/report-cards`: the goal's milestone report cards (GI6). A milestone passed with no card for
 * its pass gets one on this read. And `POST …/report-cards/:milestoneId/pdf` (above). No model is called.
 */
export async function handleReportCards(deps: LearnerDeps, req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
  const ofGoal = /^\/api\/goals\/([A-Za-z0-9-]+)\/report-cards$/.exec(path);
  const pdf = /^\/api\/goals\/([A-Za-z0-9-]+)\/report-cards\/([A-Za-z0-9-]+)\/pdf$/.exec(path);
  const recal = /^\/api\/goals\/([A-Za-z0-9-]+)\/report-cards\/([A-Za-z0-9-]+)\/recalibrate$/.exec(path);
  const listing = ofGoal !== null && req.method === "GET";
  const printing = pdf !== null && req.method === "POST";
  const recalibrating = recal !== null && req.method === "POST";
  if (!listing && !printing && !recalibrating) return false;
  const { store } = deps;
  if (!store) throw new HttpError(503, "state_unavailable", "Report cards aren't available.");
  try {
    if (printing) await saveCardPdf({ ...deps, store }, req, res, pdf![1]!, pdf![2]!);
    else if (recalibrating) await recalibrateCard(store, req, res, recal![1]!, recal![2]!);
    else sendJson(res, 200, { cards: reportCards(store, store.getGoal(ofGoal![1]!)) });
  } catch (err) {
    if (err instanceof StateError) throw new HttpError(404, err.code, err.message);
    throw err;
  }
  return true;
}
