import { describe, expect, it } from "vitest";
import { blankDraft, clearDraft, isBlank, keepCsvFiles, keepPdf, keptCsvFiles, keptPdf, readDraft, writeDraft, type DraftStorage, type GoalDraft } from "./draft.ts";
import type { ChosenPdf } from "../pdfChoice.ts";

function memoryStorage(): DraftStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => void items.set(k, v),
    removeItem: (k) => void items.delete(k),
  };
}

const typed: GoalDraft = {
  kind: "course",
  statement: "Pass Intro to Art History",
  why: "It's required",
  deadline: "2030-06-01",
  hours: 4.5,
  start: "rusty",
  startNote: "took it once",
  target: "proficient",
  targetNote: "a B or better",
  grade: "7",
  gradeTouched: true,
  mode: "strict",
  noOutsideHelp: true,
  sourceText: "Week 1: caves",
  hadPdf: true,
};

const chosen: ChosenPdf = { file: new File(["%PDF"], "notes.pdf"), pages: 2, encrypted: false, text: "Week 1: caves", longer: false, send: "text" };

describe("the new-goal form's draft", () => {
  it("keeps every field, per learner", () => {
    const storage = memoryStorage();
    writeDraft(storage, "a", typed);
    expect(readDraft(storage, "a")).toEqual(typed);
    expect(readDraft(storage, "b")).toBeNull();
    // A level past school is a grade like any other (D127).
    writeDraft(storage, "a", { ...typed, grade: "graduate" });
    expect(readDraft(storage, "a")?.grade).toBe("graduate");
  });

  it("is gone once cleared, with its PDF", () => {
    const storage = memoryStorage();
    writeDraft(storage, "a", typed);
    keepPdf("a", chosen);
    clearDraft(storage, "a");
    expect(readDraft(storage, "a")).toBeNull();
    expect(keptPdf("a")).toBeNull();
  });

  it("keeps the names of a CSV course's chosen files, and the files in memory until it is cleared (SC2c)", () => {
    const storage = memoryStorage();
    writeDraft(storage, "a", { ...typed, csvFiles: ["book.pdf", "notes.html"] });
    expect(readDraft(storage, "a")?.csvFiles).toEqual(["book.pdf", "notes.html"]);
    storage.setItem("openmente.goalDraft.a", JSON.stringify({ version: 1, draft: { ...typed, csvFiles: [3] } }));
    expect(readDraft(storage, "a")).toBeNull();
    const files = [new File(["%PDF"], "book.pdf")];
    keepCsvFiles("a", files);
    expect(keptCsvFiles("a")).toBe(files);
    expect(keptCsvFiles("b")).toEqual([]);
    clearDraft(storage, "a");
    expect(keptCsvFiles("a")).toEqual([]);
  });

  it("keeps a chosen PDF in memory for its learner only", () => {
    keepPdf("a", chosen);
    expect(keptPdf("a")).toBe(chosen);
    expect(keptPdf("b")).toBeNull();
    keepPdf("a", null);
    expect(keptPdf("a")).toBeNull();
  });

  it("ignores a draft from another version, or one that is broken", () => {
    const storage = memoryStorage();
    const key = "openmente.goalDraft.a";
    storage.setItem(key, JSON.stringify({ version: 0, draft: typed }));
    expect(readDraft(storage, "a")).toBeNull();
    storage.setItem(key, "{not json");
    expect(readDraft(storage, "a")).toBeNull();
    storage.setItem(key, JSON.stringify({ version: 1, draft: { ...typed, statement: 3 } }));
    expect(readDraft(storage, "a")).toBeNull();
    storage.setItem(key, JSON.stringify({ version: 1, draft: { ...typed, kind: "hobby" } }));
    expect(readDraft(storage, "a")).toBeNull();
    const { hadPdf: _, ...missingOne } = typed;
    storage.setItem(key, JSON.stringify({ version: 1, draft: missingOne }));
    expect(readDraft(storage, "a")).toBeNull();
  });

  it("works without storage", () => {
    writeDraft(null, "a", typed);
    expect(readDraft(null, "a")).toBeNull();
  });

  it("knows a form with nothing typed", () => {
    const blank = blankDraft(3);
    expect(isBlank({ ...blank }, blank)).toBe(true);
    expect(isBlank({ ...blank, why: "x" }, blank)).toBe(false);
    expect(isBlank({ ...blank, hadPdf: true }, blank)).toBe(false);
  });
});
