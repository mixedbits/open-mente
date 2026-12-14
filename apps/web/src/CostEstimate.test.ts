import { describe, expect, it } from "vitest";
import type { Estimate, GoalEstimate } from "./api.ts";
import { costText, modelsText, noPriceNote, roadmapCostShort, tokensText } from "./CostEstimate.tsx";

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
    // A paid model without a price: "No price set" beside the button, however it is counted; the tokens, the model and
    // how to give it a price on hover. (A model on this computer costs nothing: it shows tokens, above.)
    const unpriced = est(null, ["custom/model"]);
    expect(costText(unpriced)).toBe("No price set");
    expect(costText(unpriced, "a lesson")).toBe("No price set");
    expect(tokensText(unpriced, "a lesson")).toBe("~11k–65k tokens a lesson");
    expect(noPriceNote(unpriced)).toBe("No price is set for custom/model. Set one under Usage & cost to see what things cost.");
    expect(modelsText(unpriced)).toBe(`~11k–65k tokens with anthropic/claude-haiku-5-5. ${noPriceNote(unpriced)}`);
    expect(noPriceNote(local)).toBeNull();
    expect(noPriceNote(est([0.04, 0.22]))).toBeNull();
  });

  it("says what the price is for when a paid model works beside one that costs nothing", () => {
    const mixed = { ...est([0.002, 0.02]), free: ["ollama/qwen3-vl:8b"], models: { tutor: "ollama/qwen3-vl:8b", drill: "ollama/qwen3-vl:8b", grader: "anthropic/claude-haiku-5-5" } };
    expect(costText(mixed)).toBe("≈ $0.002–0.02 for the grader");
    expect(costText(mixed, "each")).toBe("≈ $0.002–0.02 each for the grader");
    expect(modelsText(mixed)).toBe(
      "~11k–65k tokens with ollama/qwen3-vl:8b, anthropic/claude-haiku-5-5. The price is for the grader (anthropic/claude-haiku-5-5); ollama/qwen3-vl:8b costs nothing.",
    );
    // Several paid roles and several free models are listed as a sentence would.
    const many = { ...est([1, 2]), free: ["ollama/a", "ollama/b"], models: { planner: "p/x", tutor: "p/x", drill: "ollama/a", grader: "ollama/b" } };
    expect(costText(many)).toBe("≈ $1.00–2.00 for the planner and the tutor");
    expect(modelsText(many)).toContain("The price is for the planner and the tutor (p/x); ollama/a and ollama/b cost nothing.");
    // Every model paid: as before.
    expect(costText({ ...mixed, free: [] })).toBe("≈ $0.002–0.02");
    // The cost of finishing a roadmap, in a few words, names the paid part too.
    const goal = (e: Estimate) => ({ roadmap: { ...e, sessions: [3, 4], hours: 2, planStatus: "approved" } }) as unknown as GoalEstimate;
    expect(roadmapCostShort(goal(mixed))).toBe("≈ $0.002–0.02 to finish (the grader)");
    expect(roadmapCostShort(goal({ ...mixed, free: [] }))).toBe("≈ $0.002–0.02 to finish");
  });
});
