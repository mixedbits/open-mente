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
  it("has the card's lines in the card's order: the rating, a warning, the concepts, what was missed, mix-ups, effort", () => {
    const card = stored({
      passedBy: "checkpoint",
      checkpoint: { score: 0.83, concepts: [{ title: "Limits", score: 0.83 }], missed: [{ concept: "Limits", question: "Evaluate $\\lim_{x\\to 0} x$." }] },
      concepts: [
        concept({ mixUpsFixed: ["sign of the limit"], mixUpsOpen: ["one-sided limits"], slips: 2, objectives: [{ text: "o", shown: true }] }),
        concept({ id: "d", title: "Continuity", level: "mastered", score: 0.69 }),
      ],
    });
    const blocks = printBlocks(card);
    expect(blocks.map((b) => (b.kind === "heading" ? b.text : b.kind))).toEqual(["paragraph", "paragraph", "paragraph", "paragraph", "table", "paragraph", "Missed on the checkpoint", "list", "Mix-ups", "list", "paragraph", "paragraph"]);
    expect(blocks[0]).toEqual({ kind: "paragraph", text: "**Shaky.** Passed, but something below needs attention." });
    expect(blocks[1]).toEqual({ kind: "paragraph", text: "Checkpoint 83% · 1 mastered · 1 proficient · 1 slipping", muted: true });
    expect(blocks[3]).toEqual({ kind: "paragraph", text: "**Slipping: Continuity.** by the pass, your recent answers were at 69%, and not climbing. A short review keeps it mastered." });
    expect(blocks[4]).toEqual({
      kind: "table",
      head: ["Concept", "Rating", "Direction", "Next", "Objectives"],
      rows: [
        ["Limits", "●●○ Proficient", "84%", "Practise it", "1 of 1 objective shown"],
        ["Continuity", "●●● Mastered, slipping", "69%", "Review it: a few good answers bring it back over 80%", "—"],
      ],
    });
    expect(blocks[5]).toMatchObject({ kind: "paragraph", muted: true, text: expect.stringMatching(/^●●● Mastered/) });
    expect(blocks[7]).toEqual({ kind: "list", items: ["Evaluate $\\lim_{x\\to 0} x$. (Limits)"] });
    expect(blocks[9]).toEqual({ kind: "list", items: ["Fixed: sign of the limit (Limits)", "Still open: one-sided limits (Limits)"] });
    expect(blocks[10]).toMatchObject({ muted: true, text: expect.stringMatching(/^2 slips/) });
  });

  it("has no Objectives column when no lesson named objectives, and no warning when nothing slipped", () => {
    const blocks = printBlocks(stored());
    expect(blocks.find((b) => b.kind === "table")).toMatchObject({ head: ["Concept", "Rating", "Direction", "Next"], rows: [["Limits", "●●○ Proficient", "84%", "Practise it"]] });
    expect(blocks.some((b) => b.kind === "paragraph" && b.text.startsWith("**Slipping"))).toBe(false);
  });

  it("says a card from before a roadmap change is one, and leaves out what it has nothing for", () => {
    const blocks = printBlocks(stored({}, false));
    expect(blocks[3]).toMatchObject({ kind: "paragraph", muted: true, text: expect.stringMatching(/^From before the roadmap changed/) });
    expect(blocks.some((b) => b.kind === "heading")).toBe(false);
  });
});
