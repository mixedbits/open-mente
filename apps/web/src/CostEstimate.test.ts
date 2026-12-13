import { describe, expect, it } from "vitest";
import type { Estimate } from "./api.ts";
import { costText, modelsText } from "./CostEstimate.tsx";

const est = (costUsd: [number, number] | null, unpriced: string[] = []): Estimate => ({
  tokens: [11_000, 65_000],
  costUsd,
  unpriced,
  free: [],
  calibrated: false,
  models: { tutor: "anthropic/claude-haiku-5-5" },
});

describe("estimate text", () => {
  it("shows the cost when there is one, with tokens and the model on hover", () => {
    const e = est([0.04, 0.22]);
    expect(costText(e, "a session")).toBe("≈ $0.04–0.22 a session");
    expect(modelsText(e)).toBe("~11k–65k tokens with anthropic/claude-haiku-5-5");
  });

  it("shows tokens only for models on this computer or without a price", () => {
    const local = { ...est([0, 0]), free: ["ollama/qwen3-vl:8b"], models: { tutor: "ollama/qwen3-vl:8b" } };
    expect(costText(local)).toBe("~11k–65k tokens");
    expect(modelsText(local)).toBe("With ollama/qwen3-vl:8b");
    expect(costText(est(null, ["custom/model"]))).toBe("~11k–65k tokens (no price for custom/model)");
  });

  it("says what the price is for when a paid model works beside one that costs nothing", () => {
    const mixed = { ...est([0.002, 0.02]), free: ["ollama/qwen3-vl:8b"], models: { tutor: "ollama/qwen3-vl:8b", drill: "ollama/qwen3-vl:8b", grader: "anthropic/claude-haiku-5-5" } };
    expect(costText(mixed)).toBe("≈ $0.002–0.02 for grading");
    expect(costText(mixed, "each")).toBe("≈ $0.002–0.02 each for grading");
    expect(modelsText(mixed)).toBe(
      "~11k–65k tokens with ollama/qwen3-vl:8b, anthropic/claude-haiku-5-5. The price is for grading with anthropic/claude-haiku-5-5; ollama/qwen3-vl:8b costs nothing.",
    );
    // Every model paid, or the one free model alone: as before.
    expect(costText({ ...mixed, free: [] })).toBe("≈ $0.002–0.02");
  });
});
