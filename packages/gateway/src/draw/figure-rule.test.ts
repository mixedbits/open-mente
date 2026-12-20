import { SKETCH_BRIEF, SKETCH_HELP } from "@openmente/sketch";
import { FIGURES_BRIEF, FIGURES_HELP } from "figurefactory";
import { describe, expect, it } from "vitest";
import { FIGURE_AFTER_JSON, FIGURE_HELP_TOKENS, FIGURE_RULE, FIGURE_RULE_TOKENS, figureHelpFor } from "./figure-rule.ts";

// FE4: what the tutors are told about drawing, figures in place of sketches.

describe("the figure rule in a text tutor's instructions", () => {
  it("carries the figures brief and the rules a figure keeps, and nothing of the sketch language", () => {
    expect(FIGURE_RULE).toContain(FIGURES_BRIEF);
    expect(FIGURE_RULE).toContain('language is "figure"');
    expect(FIGURE_RULE).toContain("one figure a reply unless asked for more");
    expect(FIGURE_RULE).toContain("never works out, shows or hints at the answer");
    // The dedicated paths come first where they fit (D161, until FE6).
    expect(FIGURE_RULE).toContain("vectors, graph or geometry block");
    expect(FIGURE_RULE).not.toContain(SKETCH_BRIEF.slice(0, 80));
    expect(FIGURE_RULE).not.toContain("```sketch");
    expect(FIGURE_RULE).not.toContain(FIGURES_HELP.slice(0, 200));
  });

  it("is counted whole, and stays short: it is in every cached instruction", () => {
    expect(FIGURE_RULE_TOKENS * 4).toBeGreaterThanOrEqual(FIGURE_RULE.length);
    expect(FIGURE_RULE.length).toBeLessThan(1600);
  });
});

describe("the figures help in a turn", () => {
  it("comes after the learner's words only when they ask for a picture, with no sketch help", () => {
    expect(figureHelpFor("What is a cell?")).toBe("");
    const help = figureHelpFor("Draw a cell");
    expect(help.startsWith("\n\n(If a picture would help answer this, you can draw one: ")).toBe(true);
    expect(help).toContain(FIGURES_HELP);
    expect(help).not.toContain(SKETCH_HELP.slice(0, 80));
    expect(FIGURE_HELP_TOKENS * 4).toBeGreaterThanOrEqual(help.length);
  });

  it("tells a JSON tutor to put the figure after its JSON, and is counted with that too", () => {
    const help = figureHelpFor("Can you sketch the water cycle?", FIGURE_AFTER_JSON);
    expect(help.endsWith(`\n${FIGURE_AFTER_JSON})`)).toBe(true);
    expect(FIGURE_HELP_TOKENS * 4).toBeGreaterThanOrEqual(help.length);
  });
});
