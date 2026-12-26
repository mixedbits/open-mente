import { describe, expect, it } from "vitest";
import { findModels } from "./ModelChoice.tsx";

const models = [
  { ref: "openrouter/qwen/qwen3.6-flash", label: "Qwen: Qwen3.6 Flash" },
  { ref: "openrouter/qwen/qwen3.6-flash:batch", label: "Qwen: Qwen3.6 Flash (batch)" },
  { ref: "anthropic/claude-haiku", label: "Haiku" },
];
const found = (query: string) => findModels(models, query).map((m) => m.ref);

describe("the model picker's search", () => {
  it("finds every word typed, in any order and case, in the name or the reference", () => {
    expect(found("flash QWEN")).toEqual([models[0]!.ref, models[1]!.ref]);
    expect(found("qwen batch")).toEqual([models[1]!.ref]);
    expect(found("anthropic")).toEqual([models[2]!.ref]);
    expect(found("qwen haiku")).toEqual([]);
  });

  it("shows every model with nothing typed", () => {
    expect(found("  ")).toHaveLength(3);
  });
});
