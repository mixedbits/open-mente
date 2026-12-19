import { describe, expect, it } from "vitest";
import type { ConceptReport, StoredReportCard } from "../api.ts";
import { printBlocks } from "./cardPrint.ts";

const concept = (more: Partial<ConceptReport>): ConceptReport => ({
  id: "c",
  title: "Limits",
  level: "proficient",
  score: 0.84,
  next: null,
  placed: false,
  objectives: [],
  mixUpsFixed: [],
  mixUpsOpen: [],
  slips: 0,
  lessons: 1,
  practice: 4,
  minutes: 25,
  history: { points: [], changes: [] },
  ...more,
});
const stored = (more: Partial<StoredReportCard["card"]> = {}, current = true): StoredReportCard => ({
  milestoneId: "m1",
  current,
  card: { milestoneTitle: "Foundations", goalStatement: "Calculus", learnerName: "Maya", passedAt: "2026-12-14T10:00:00Z", passedBy: "placement", checkpoint: null, concepts: [concept({})], ...more },
});

describe("a report card's text on paper (GI6b)", () => {
  it("has the card's lines in the card's order: how it was passed, the concepts, what was missed, mix-ups, effort, keep practising", () => {
    const card = stored({
      passedBy: "checkpoint",
      checkpoint: { score: 0.83, concepts: [{ title: "Limits", score: 0.83 }], missed: [{ concept: "Limits", question: "Evaluate $\\lim_{x\\to 0} x$." }] },
      concepts: [concept({ mixUpsFixed: ["sign of the limit"], mixUpsOpen: ["one-sided limits"], slips: 2, objectives: [{ text: "o", shown: true }] }), concept({ id: "d", title: "Continuity", level: "mastered", score: 0.95 })],
    });
    const blocks = printBlocks(card);
    expect(blocks.map((b) => (b.kind === "heading" ? b.text : b.kind))).toEqual(["paragraph", "paragraph", "table", "Missed on the checkpoint", "list", "Mix-ups", "list", "paragraph", "paragraph", "paragraph", "Keep practising", "list"]);
    expect(blocks[0]).toMatchObject({ kind: "paragraph", text: expect.stringMatching(/checkpoint at 83%/) });
    expect(blocks[1]).toMatchObject({ kind: "paragraph", muted: true, text: expect.stringMatching(/^Level is what you've earned/) });
    expect(blocks[2]).toEqual({
      kind: "table",
      head: ["Concept", "Level", "Recent answers", "Objectives"],
      rows: [
        ["Limits", "Proficient. Not mastered yet: that takes practice, then good answers two or more days later", "84%", "1 of 1 objective shown"],
        ["Continuity", "Mastered. Practised, then answered well again two or more days later", "95%", "—"],
      ],
    });
    expect(blocks[4]).toEqual({ kind: "list", items: ["Evaluate $\\lim_{x\\to 0} x$. (Limits)"] });
    expect(blocks[6]).toEqual({ kind: "list", items: ["Fixed: sign of the limit (Limits)", "Still open: one-sided limits (Limits)"] });
    expect(blocks[7]).toMatchObject({ muted: true, text: expect.stringMatching(/^2 slips/) });
    // Only what isn't mastered is left to practise.
    expect(blocks.at(-1)).toMatchObject({ kind: "list", items: [expect.stringMatching(/^\*\*Limits\*\*: /)] });
  });

  it("has no Objectives column when no lesson named objectives", () => {
    const table = printBlocks(stored()).find((b) => b.kind === "table");
    expect(table).toMatchObject({ head: ["Concept", "Level", "Recent answers"], rows: [["Limits", expect.any(String), "84%"]] });
  });

  it("says a card from before a roadmap change is one, and leaves out what it has nothing for", () => {
    const blocks = printBlocks(stored({}, false));
    expect(blocks[1]).toMatchObject({ kind: "paragraph", muted: true, text: expect.stringMatching(/^From before the roadmap changed/) });
    expect(blocks.some((b) => b.kind === "heading" && b.text !== "Keep practising")).toBe(false);
  });
});
