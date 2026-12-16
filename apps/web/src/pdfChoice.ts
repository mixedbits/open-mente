import * as api from "./api.ts";
import type { GoalPdfChoice, PdfChoice, PlanFrom } from "./api.ts";
import { base64 } from "./phone/encoding.ts";

/** A PDF chosen in a form, before it is kept with a goal. */
export interface ChosenPdf {
  file: File;
  pages: number;
  /** Locked against changes: providers refuse it, so only its text can be sent. */
  encrypted: boolean;
  /** The text read from it, as it was put in the box. */
  text: string;
  /** It is longer than the box: `text` is its first part. */
  longer: boolean;
  /** What the learner picked to send. */
  send: PlanFrom;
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
export function choiceToKeep(pdf: ChosenPdf, box: string, choice: PdfChoice | null): PlanFrom | null {
  if (pdf.send === "text") return "text";
  if (isCorrected(pdf, box) || !choice) return null;
  return "pdf";
}

/** What is picked when the choice for a kept PDF is shown: the learner's own, or, the first time, the PDF (the text, if they corrected it). */
export function shownPick(kept: GoalPdfChoice): PlanFrom {
  if (kept.send) return kept.send;
  return kept.corrected ? "text" : "pdf";
}

/** Building with the choice on the page and nothing changed in it: what was picked there is the learner's choice from now on. */
export async function keepShownPick(slug: string, kept: GoalPdfChoice | null | undefined): Promise<void> {
  if (!kept || kept.send) return;
  await api.choosePlanFrom(slug, shownPick(kept));
}

/** Keep a chosen PDF with its goal, on this computer. `box`: the text box as it was saved with the goal. */
export async function keepWithGoal(slug: string, pdf: ChosenPdf, box: string, choice: PdfChoice | null): Promise<void> {
  const data = base64(new Uint8Array(await pdf.file.arrayBuffer()));
  await api.savePdf(slug, { name: pdf.file.name, pages: pdf.pages, encrypted: pdf.encrypted, corrected: isCorrected(pdf, box), send: choiceToKeep(pdf, box, choice), data });
}
