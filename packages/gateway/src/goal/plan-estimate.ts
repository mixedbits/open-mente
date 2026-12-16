import { planningChars } from "../space/space.ts";
import type { ProviderInfo } from "../models/providers.ts";
import type { Goal, Store } from "../state/store.ts";
import { estimatePlan, estimatePlanFrom, type Estimate, type EstimateContext } from "../usage/estimate.ts";
import { planningTextChars } from "./document.ts";
import { choiceFor, goalPdf, isScan, pdfReader, pdfToSend, type GoalPdf, type PlanFrom } from "./pdf.ts";

/** What building this goal's roadmap costs as things are set: the PDF's pages where the PDF is sent, else the text it is planned from. */
export async function estimateGoalPlan(store: Store, ctx: EstimateContext, goal: Goal): Promise<Estimate> {
  // Planning a research space (again, or deeper) reads its material.
  if (goal.space) return estimatePlan(ctx, planningChars(store, goal));
  const sending = await pdfToSend(store, ctx, goal);
  if (sending) return estimatePlanFrom(ctx, { pdfPages: sending.pdf.pages, provider: sending.reader.provider.id });
  return estimatePlanFrom(ctx, { textChars: planningTextChars(store, goal.id) });
}

/** The two ways to plan from a PDF, each with what it costs, and who the file would go to. */
export interface PdfChoice {
  /** The provider the file would go to: its name, and its id to keep with the choice. */
  provider: string;
  providerId: string;
  pdf: Estimate;
  text: Estimate;
}

/** Who gets the file, as the learner is told. OpenRouter hands it on to whoever runs the model. */
function goesTo(provider: ProviderInfo): string {
  return provider.id === "openrouter" ? "OpenRouter and the company that runs the model" : provider.label;
}

/** The choice for a PDF, or null when only its text can be sent: then there is nothing to choose. */
export async function pdfChoice(ctx: EstimateContext, pdf: Pick<GoalPdf, "pages" | "encrypted">, textChars: number): Promise<PdfChoice | null> {
  const reader = await pdfReader(ctx, pdf);
  if (!reader) return null;
  return {
    provider: goesTo(reader.provider),
    providerId: reader.provider.id,
    pdf: await estimatePlanFrom(ctx, { pdfPages: pdf.pages, provider: reader.provider.id }),
    text: await estimatePlanFrom(ctx, { textChars }),
  };
}

/** The choice for the PDF kept with a goal, and what the learner chose (null: not asked yet). */
export async function goalPdfChoice(store: Store, ctx: EstimateContext, goal: Goal): Promise<(PdfChoice & { name: string; corrected: boolean; scan: boolean; send: PlanFrom | null }) | null> {
  const pdf = goal.space ? null : goalPdf(store, goal.id);
  if (!pdf) return null;
  const reader = await pdfReader(ctx, pdf);
  const choice = await pdfChoice(ctx, pdf, planningTextChars(store, goal.id));
  return reader && choice && { ...choice, name: pdf.name, corrected: pdf.corrected, scan: isScan(store, goal), send: choiceFor(pdf, reader.provider) };
}
