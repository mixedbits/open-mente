import { afterEach, describe, expect, it, vi } from "vitest";
import type { GoalPdfChoice, PdfChoice } from "./api.ts";
import { choiceToKeep, isCorrected, isScan, keepShownPick, pdfProblem, pdfTitle, SCAN_NEEDS, shownPick, TEXT_TOO_SHORT, type ChosenPdf } from "./pdfChoice.ts";

const pdf: ChosenPdf = { file: new File(["%PDF"], "Linear algebra v1.2.pdf"), pages: 3, encrypted: false, text: "Unit 1\nUnit 2\nUnit 3\nUnit 4", longer: false, send: "pdf" };

describe("a PDF chosen in a form", () => {
  it("is corrected once its text is changed, not by space around it or by changing it back", () => {
    expect(isCorrected(pdf, pdf.text)).toBe(false);
    expect(isCorrected(pdf, `${pdf.text}\n`)).toBe(false);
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

describe("a scan", () => {
  const scan: ChosenPdf = { ...pdf, text: "" };
  const choice = {} as PdfChoice;

  it("is a PDF with no text in it, and is kept to be sent itself", () => {
    expect(isScan(pdf)).toBe(false);
    expect(isScan(scan)).toBe(true);
    expect(choiceToKeep(scan, "", choice)).toBe("pdf");
  });

  it("stops the form only where nothing can read it and no text was typed instead", () => {
    const typed = "Week 1: vectors. Week 2: matrices.";
    expect(pdfProblem(scan, "", choice)).toBeNull();
    expect(pdfProblem(scan, "", null)).toBe(SCAN_NEEDS);
    expect(pdfProblem(scan, "", undefined)).toMatch(/Still checking/);
    expect(pdfProblem(scan, typed, null)).toBeNull();
    expect(choiceToKeep(scan, typed, choice)).toBeNull();
    expect(pdfProblem(pdf, pdf.text, null)).toBeNull();
    expect(pdfProblem(null, "", undefined)).toBeNull();
  });

  it("stops the form where too little was typed to plan from: neither the text nor the PDF would be used", () => {
    expect(pdfProblem(scan, "Ch. 1-5", choice)).toBe(TEXT_TOO_SHORT);
    expect(pdfProblem(pdf, "Ch. 1-5", choice)).toBe(TEXT_TOO_SHORT);
    expect(pdfProblem(pdf, "", choice)).toBe(TEXT_TOO_SHORT);
  });
});

describe("the choice for a PDF kept with a goal, where its roadmap is built", () => {
  const kept = (more: Partial<GoalPdfChoice>) => ({ name: "a.pdf", corrected: false, send: null, ...more }) as GoalPdfChoice;
  afterEach(() => vi.unstubAllGlobals());

  it("picks the PDF the first time it is shown, the text if that was corrected, and then what the learner chose", () => {
    expect(shownPick(kept({}))).toBe("pdf");
    expect(shownPick(kept({ corrected: true }))).toBe("text");
    expect(shownPick(kept({ send: "text" }))).toBe("text");
    expect(shownPick(kept({ corrected: true, send: "pdf" }))).toBe("pdf");
    // A scan has no text to send, whatever was stored.
    expect(shownPick(kept({ scan: true, corrected: true }))).toBe("pdf");
    expect(shownPick(kept({ scan: true, send: "text" }))).toBe("pdf");
  });

  it("is kept on building only when it was shown, and not asked of again", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), Response.json({ pdf: {} })));
    await keepShownPick("goal", null);
    await keepShownPick("goal", undefined);
    await keepShownPick("goal", kept({ send: "text" }));
    expect(sent).toEqual([]);
    await keepShownPick("goal", kept({}));
    expect(sent).toEqual([{ send: "pdf" }]);
  });
});
