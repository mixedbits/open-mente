import { describe, expect, it } from "vitest";
import { ConfigSchema } from "../config.ts";
import { cachedUntil, CACHE_MS, copyTokenLimit, namedSections, noteCached, sectionAt, sectionPart, writesCache, type Copy } from "./copy.ts";

const section = (heading: string, block: number) => ({ heading, text: `${heading} text.`, words: 3, block });
const COPY: Copy = {
  id: 1,
  title: "A paper",
  sections: [section("Opening", 0), section("1 Introduction", 2), section("2 Methods", 5), section("3 Results", 9), section("Self-Attention Layers", 12)],
};

describe("the parts of a copy a question needs (RT1)", () => {
  it("knows which section a block of the copy is in", () => {
    expect(sectionAt(COPY, 0)).toBe(0);
    expect(sectionAt(COPY, 4)).toBe(1);
    expect(sectionAt(COPY, 5)).toBe(2);
    expect(sectionAt(COPY, 99)).toBe(4);
    expect(sectionAt({ ...COPY, sections: [section("Late start", 3)] }, 1)).toBeNull();
  });

  it("finds the sections a question names, by number or by its heading's words", () => {
    expect(namedSections("What does section 3 say?", COPY)).toEqual([2]);
    expect(namedSections("Compare sections 2 and 4", COPY)).toEqual([1, 3]);
    expect(namedSections("Explain §4, please", COPY)).toEqual([3]);
    expect(namedSections("What is in part 1?", COPY)).toEqual([0]);
    expect(namedSections("What were the results?", COPY)).toEqual([3]);
    expect(namedSections("how do the self-attention layers work", COPY)).toEqual([4]);
    // Only some of a heading's words, a number that isn't a section, or none: nothing.
    expect(namedSections("what is attention", COPY)).toEqual([]);
    expect(namedSections("section 40", COPY)).toEqual([]);
    expect(namedSections("What is this about?", COPY)).toEqual([]);
    // At most a few.
    expect(namedSections("sections 1, 2, 3, 4 and 5", COPY)).toHaveLength(3);
  });

  it("cuts a long section between words", () => {
    expect(sectionPart("short", 100)).toBe("short");
    expect(sectionPart("one two three four five", 12)).toBe("one two");
  });
});

describe("how much of the copies a question carries", () => {
  it("is a share of the model's window, and of the monthly budget when one is set", async () => {
    expect(await copyTokenLimit(ConfigSchema.parse({ models: { primary: "anthropic/claude-opus-5-5" } }))).toBe(100_000);
    expect(await copyTokenLimit(ConfigSchema.parse({ models: { primary: "ollama/qwen3-vl:8b" } }))).toBe(8000);
    // $10 a month: 2% of it, at $4 a million input tokens, is 50,000 tokens.
    expect(await copyTokenLimit(ConfigSchema.parse({ models: { primary: "anthropic/claude-opus-5-5" }, usage: { monthlyBudgetUsd: 10 } }))).toBe(50_000);
    // A model on this computer costs nothing: the budget doesn't limit it.
    expect(await copyTokenLimit(ConfigSchema.parse({ models: { primary: "ollama/qwen3-vl:8b" }, usage: { monthlyBudgetUsd: 1 } }))).toBe(8000);
    expect(await copyTokenLimit(ConfigSchema.parse({}))).toBe(0);
  });
});

describe("the copies in a model's cache", () => {
  it("only Claude, asked directly, is sent a breakpoint that writes the cache", () => {
    const config = ConfigSchema.parse({});
    expect(writesCache("anthropic/claude-opus-5-5", config)).toBe(true);
    expect(writesCache("anthropic/claude-opus-4-8", config)).toBe(false);
    expect(writesCache("openai/gpt-6-sol", config)).toBe(false);
    expect(writesCache("ollama/qwen3-vl:8b", config)).toBe(false);
  });

  it("counts a copy as cached for five minutes after a call reported most of it read or written", () => {
    const prefix = "x".repeat(4000); // 1,000 tokens
    const now = 1_000_000;
    // Only the system prompt was cached: not the copy.
    noteCached("anthropic/m", prefix, { cacheRead: 300, cacheWrite: 0 }, now);
    expect(cachedUntil("anthropic/m", prefix, now)).toBeNull();
    noteCached("anthropic/m", prefix, { cacheRead: 0, cacheWrite: 1000 }, now);
    expect(cachedUntil("anthropic/m", prefix, now + 1000)).toBe(now + CACHE_MS);
    // Another model, or another copy, isn't cached; nor is this one after the pause.
    expect(cachedUntil("anthropic/other", prefix, now)).toBeNull();
    expect(cachedUntil("anthropic/m", `${prefix}y`, now)).toBeNull();
    expect(cachedUntil("anthropic/m", prefix, now + CACHE_MS)).toBeNull();
    noteCached("anthropic/m", prefix, undefined, now + CACHE_MS);
    expect(cachedUntil("anthropic/m", prefix, now + CACHE_MS)).toBeNull();
  });
});
