import { describe, expect, it } from "vitest";
import type { PdfChoice } from "./api.ts";
import { choiceToKeep, isCorrected, pdfTitle, type ChosenPdf } from "./pdfChoice.ts";

const pdf: ChosenPdf = { file: new File(["%PDF"], "Linear algebra v1.2.pdf"), pages: 3, encrypted: false, text: "Unit 1\nUnit 2", longer: false, send: "pdf" };

describe("a PDF chosen in a form", () => {
  it("is corrected once its text is changed, not by space around it or by changing it back", () => {
    expect(isCorrected(pdf, "Unit 1\nUnit 2")).toBe(false);
    expect(isCorrected(pdf, "Unit 1\nUnit 2\n")).toBe(false);
    expect(isCorrected(pdf, "Unit 1\nUnit two")).toBe(true);
    expect(isCorrected(pdf, "")).toBe(true);
  });

  it("keeps the choice only where there was one to make, and a choice of text always", () => {
    const choice = {} as PdfChoice;
    expect(choiceToKeep(pdf, pdf.text, choice)).toBe("pdf");
    expect(choiceToKeep(pdf, pdf.text, null)).toBeNull();
    expect(choiceToKeep(pdf, "corrected", choice)).toBeNull();
    expect(choiceToKeep({ ...pdf, send: "text" }, pdf.text, null)).toBe("text");
  });

  it("is named after its file", () => {
    expect(pdfTitle(pdf)).toBe("Linear algebra v1.2");
  });
});
