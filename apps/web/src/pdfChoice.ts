import * as api from "./api.ts";
import type { GoalPdfChoice, PdfChoice, PlanFrom } from "./api.ts";
import { MIN_TEXT } from "./fileText.ts";
import { base64 } from "./phone/encoding.ts";

/** A PDF chosen in a form, before it is kept with a goal. */
export interface ChosenPdf {
  file: File;
  pages: number;
  /** Its text page by page (`FileText`). */
  pageTexts?: string[];
  /** Locked against changes: providers refuse it, so only its text can be sent. */
  encrypted: boolean;
  /** The text read from it, as it was put in the box. */
  text: string;
  /** It is longer than the box: `text` is its first part. */
  longer: boolean;
  /** What the learner picked to send. */
  send: PlanFrom;
}

/** Pages with no text in them: there is only the file itself to plan from (PF3). */
export const isScan = (pdf: ChosenPdf): boolean => !pdf.text.trim();

/** Why a goal can't be planned from a scan, for the form that has it. */
export const SCAN_NEEDS =
  "Your planning model can't read this scan. Claude, Gemini and most GPT models can (Settings, Model), if it isn't locked or too long: 100 pages, or 1,000 for Gemini. Or paste the text in the box.";

/** Why the text in the box can't be planned from, with a PDF chosen. */
export const TEXT_TOO_SHORT = "The text in the box is too short to plan your roadmap from: add more. Or choose the PDF again to use it as it was.";

/**
 * What stops a form from going on with this PDF, or null: too little text in the box in its place, or a scan that no
 * model can be sent. `choice`: undefined while it isn't known yet.
 */
export function pdfProblem(pdf: ChosenPdf | null, box: string, choice: PdfChoice | null | undefined): string | null {
  if (!pdf || box.trim().length >= MIN_TEXT) return null;
  if (box.trim() || !isScan(pdf)) return TEXT_TOO_SHORT;
  if (choice === undefined) return "Still checking whether your planning model can read this scan. Try again in a moment, or paste the text in the box.";
  return choice ? null : SCAN_NEEDS;
}

/** The learner changed the text read from the PDF: the box is then what is planned from. */
export function isCorrected(pdf: ChosenPdf, box: string): boolean {
  return box.trim() !== pdf.text.trim();
}

/** A document's name: its file's, without the extension. */
export function pdfTitle(pdf: ChosenPdf): string {
  return pdf.file.name.replace(/\.[^.]+$/, "");
}

/** What is kept as the learner's choice; null when they weren't shown it, or changed the text: only text is sent until they choose where the roadmap is built. */
export function choiceToKeep(pdf: ChosenPdf, box: string, choice: PdfChoice | null | undefined): PlanFrom | null {
  if (pdf.send === "text") return "text";
  if (isCorrected(pdf, box) || !choice) return null;
  return "pdf";
}

/** What is picked when the choice for a kept PDF is shown: the learner's own, or, the first time, the PDF (the text, if they corrected it). */
export function shownPick(kept: GoalPdfChoice): PlanFrom {
  // (A scan has no text to send.)
  if (kept.scan) return "pdf";
  if (kept.send) return kept.send;
  return kept.corrected ? "text" : "pdf";
}

/** Building with the choice on the page and nothing changed in it: what was picked there is the learner's choice from now on. */
export async function keepShownPick(slug: string, kept: GoalPdfChoice | null | undefined): Promise<void> {
  if (!kept || kept.send === shownPick(kept)) return;
  await api.choosePlanFrom(slug, shownPick(kept), kept.providerId);
}

/** Keep a chosen PDF with its goal, on this computer. `box`: the text box as it was saved with the goal. */
export async function keepWithGoal(slug: string, pdf: ChosenPdf, box: string, choice: PdfChoice | null | undefined): Promise<void> {
  const data = base64(new Uint8Array(await pdf.file.arrayBuffer()));
  await api.savePdf(slug, { name: pdf.file.name, pages: pdf.pages, encrypted: pdf.encrypted, corrected: isCorrected(pdf, box), send: choiceToKeep(pdf, box, choice), sendTo: choice?.providerId ?? null, data });
}
