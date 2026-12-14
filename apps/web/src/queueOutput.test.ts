import { describe, expect, it } from "vitest";
import type { OutputCall } from "./api.ts";
import { applyOutputEvent, callHeading, callLabel, NO_OUTPUT, roleLabel } from "./queueOutput.ts";

/** Started at 14:03:05 on this computer's clock. */
const STARTED = new Date(2026, 11, 13, 14, 3, 5).toISOString();
const call = (over: Partial<OutputCall> = {}): OutputCall => ({ id: 1, purpose: "lesson", model: "anthropic/claude-x", startedAt: STARTED, prompt: { system: "", messages: [] }, thinking: "", text: "", state: "writing", message: null, ...over });

describe("a queue item's model output (QO1)", () => {
  it("heads each call with what it is for, the model, how it is going and when it started", () => {
    expect(callHeading(call())).toBe("Lesson · anthropic/claude-x · writing… · started 14:03:05");
    expect(callHeading(call({ purpose: "checks", state: "done" }))).toBe("Check questions · anthropic/claude-x · done · started 14:03:05");
    expect(callHeading(call({ state: "failed", message: "Out of credit." }))).toBe("Lesson · anthropic/claude-x · failed: Out of credit. · started 14:03:05");
    expect(callHeading(call({ state: "cancelled", startedAt: "?" }))).toBe("Lesson · anthropic/claude-x · stopped");
    expect([callLabel(null), callLabel("plan"), callLabel("sources")]).toEqual(["Model call", "Roadmap", "sources"]);
  });

  it("builds the record from the stream: what was kept, then each call, piece and end", () => {
    let record = applyOutputEvent(NO_OUTPUT, "record", { calls: [call({ text: "Hel" })], trimmed: false, ended: false });
    record = applyOutputEvent(record, "delta", { call: 1, text: "lo", thinking: false });
    record = applyOutputEvent(record, "call-end", { call: 1, state: "done", message: null });
    record = applyOutputEvent(record, "call", { call: call({ id: 2, purpose: "checks" }) });
    record = applyOutputEvent(record, "delta", { call: 2, text: "Hmm.", thinking: true });
    record = applyOutputEvent(record, "delta", { call: 2, text: "[]", thinking: false });
    record = applyOutputEvent(record, "end", {});
    expect(record.ended).toBe(true);
    expect(record.calls.map((c) => [c.id, c.state, c.thinking, c.text])).toEqual([
      [1, "done", "", "Hello"],
      [2, "writing", "Hmm.", "[]"],
    ]);
  });
});

describe("the prompt each call was sent (QO3)", () => {
  it("comes with the call when it starts, and stays with it as the call is written", () => {
    const prompt = { system: "You write lessons.", messages: [{ role: "user", text: "Teach osmosis.\n[image]" }] };
    let record = applyOutputEvent(NO_OUTPUT, "call", { call: call({ prompt }) });
    record = applyOutputEvent(record, "delta", { call: 1, text: "{}", thinking: false });
    record = applyOutputEvent(record, "call-end", { call: 1, state: "done", message: null });
    expect(record.calls.map((c) => [c.prompt, c.text, c.state])).toEqual([[prompt, "{}", "done"]]);
    expect([roleLabel("user"), roleLabel("assistant"), roleLabel("toolResult"), roleLabel("other")]).toEqual(["User", "Assistant", "Tool result", "other"]);
  });
});
