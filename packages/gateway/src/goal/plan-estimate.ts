import { planningChars } from "../space/space.ts";
import type { Goal, Store } from "../state/store.ts";
import { estimatePlan, estimatePlanFrom, type Estimate, type EstimateContext } from "../usage/estimate.ts";
import { planningTextChars } from "./document.ts";
import { goalPdf, isScan, pdfReader, pdfToSend, type GoalPdf, type PlanFrom } from "./pdf.ts";

/** What building this goal's roadmap costs as things are set: the PDF's pages where the PDF is sent, else the text it is planned from. */
export function estimateGoalPlan(store: Store, ctx: EstimateContext, goal: Goal): Promise<Estimate> {
  // Planning a research space (again, or deeper) reads its material.
  if (goal.space) return estimatePlan(ctx, planningChars(store, goal));
  const pdf = pdfToSend(store, ctx.config, goal);
  if (pdf) return estimatePlanFrom(ctx, { pdfPages: pdf.pages });
  return estimatePlanFrom(ctx, { textChars: planningTextChars(store, goal.id) });
}

/** The two ways to plan from a PDF, each with what it costs, and who the file would go to. */
export interface PdfChoice {
  provider: string;
  pdf: Estimate;
  text: Estimate;
}

/** The choice for a PDF, or null when only its text can be sent: then there is nothing to choose. */
export async function pdfChoice(ctx: EstimateContext, pdf: Pick<GoalPdf, "pages" | "encrypted">, textChars: number): Promise<PdfChoice | null> {
  const reader = pdfReader(ctx.config, pdf);
  if (!reader) return null;
  return {
    provider: reader.label,
    pdf: await estimatePlanFrom(ctx, { pdfPages: pdf.pages }),
    text: await estimatePlanFrom(ctx, { textChars }),
  };
}

/** The choice for the PDF kept with a goal, and what the learner chose (null: not asked yet). */
export async function goalPdfChoice(store: Store, ctx: EstimateContext, goal: Goal): Promise<(PdfChoice & { name: string; corrected: boolean; scan: boolean; send: PlanFrom | null }) | null> {
  const pdf = goal.space ? null : goalPdf(store, goal.id);
  if (!pdf) return null;
  const choice = await pdfChoice(ctx, pdf, planningTextChars(store, goal.id));
  return choice && { ...choice, name: pdf.name, corrected: pdf.corrected, scan: isScan(store, goal), send: pdf.send };
}
