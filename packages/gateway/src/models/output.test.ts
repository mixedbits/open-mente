import { describe, expect, it } from "vitest";
import { OUTPUT_CAP, OutputRecord, withOutput, type OutputEvent } from "./output.ts";
import { resolveProvider } from "./providers.ts";
import { streamText, type StreamEvent, type Streamer } from "./runtime.ts";
import { withUsage } from "../usage/scope.ts";

const target = { provider: resolveProvider("ollama")!, modelId: "qwen3-vl:8b", apiKey: "local" };
const context = { messages: [] };

/** A model that writes these events, one by one. */
const writes = (events: StreamEvent[]): Streamer => ({
  streamSimple: () =>
    (async function* () {
      for (const e of events) yield e;
    })(),
});

describe("a queue item's model output (QO1)", () => {
  it("keeps each call's text as it arrives, with what the call is for and its model; thinking apart", async () => {
    const record = new OutputRecord();
    const heard: OutputEvent[] = [];
    record.listen((e) => heard.push(e));
    const model = writes([
      { type: "thinking_delta", delta: "Let me see." },
      { type: "text_delta", delta: '{"title":' },
      { type: "text_delta", delta: '"Osmosis"}' },
      { type: "done", reason: "stop" },
    ]);
    await withOutput(record, () => withUsage({ purpose: "lesson" }, () => streamText(model, target, context, () => {})));
    await withOutput(record, () => withUsage({ purpose: "checks" }, () => streamText(writes([{ type: "text_delta", delta: "[]" }]), target, context, () => {})));
    const { calls, trimmed, ended } = record.snapshot();
    expect(calls.map((c) => [c.id, c.purpose, c.model, c.thinking, c.text, c.state, c.message])).toEqual([
      [1, "lesson", "ollama/qwen3-vl:8b", "Let me see.", '{"title":"Osmosis"}', "done", null],
      [2, "checks", "ollama/qwen3-vl:8b", "", "[]", "done", null],
    ]);
    expect(Number.isNaN(Date.parse(calls[0]!.startedAt))).toBe(false);
    expect([trimmed, ended]).toEqual([false, false]);
    // Heard piece by piece, as it was written.
    expect(heard.filter((e) => e.type === "delta").map((e) => e.type === "delta" && [e.call, e.text, e.thinking])).toEqual([
      [1, "Let me see.", true],
      [1, '{"title":', false],
      [1, '"Osmosis"}', false],
      [2, "[]", false],
    ]);
    expect(heard.map((e) => e.type)).toEqual(["call", "delta", "delta", "delta", "call-end", "call", "delta", "call-end"]);
  });

  it("marks a call that failed, with why", async () => {
    const record = new OutputRecord();
    const failing = writes([
      { type: "text_delta", delta: "Half" },
      { type: "error", reason: "error", error: { errorMessage: "The model is out of service." } },
    ]);
    await expect(withOutput(record, () => streamText(failing, target, context, () => {}))).rejects.toThrow(/out of service/);
    expect(record.snapshot().calls.map((c) => [c.purpose, c.text, c.state, c.message])).toEqual([[null, "Half", "failed", "The model is out of service."]]);
  });

  it("keeps nothing of a call made outside a queue item's build, or after it ended", async () => {
    const record = new OutputRecord();
    await streamText(writes([{ type: "text_delta", delta: "elsewhere" }]), target, context, () => {});
    record.end();
    await withOutput(record, () => streamText(writes([{ type: "text_delta", delta: "late" }]), target, context, () => {}));
    expect(record.snapshot()).toEqual({ calls: [], trimmed: false, ended: true });
  });

  it("keeps to the cap: the oldest calls go first, then the start of the one being written", () => {
    const record = new OutputRecord();
    const half = "a".repeat(OUTPUT_CAP / 2);
    const first = record.startCall("lesson", "m/one")!;
    record.append(first, half, false);
    record.endCall(first, "done", null);
    const second = record.startCall("checks", "m/two")!;
    record.append(second, "b".repeat(OUTPUT_CAP / 2), false);
    expect(record.snapshot().calls.length).toBe(2);
    expect(record.snapshot().trimmed).toBe(false);
    // One more character: the first call goes.
    record.append(second, "c", false);
    expect(record.snapshot().calls.map((c) => c.model)).toEqual(["m/two"]);
    expect(record.snapshot().trimmed).toBe(true);
    // The one being written past the cap on its own: its thinking goes first, then the start of its text.
    const third = record.startCall("plan", "m/three")!;
    record.append(third, "t".repeat(10), true);
    record.append(third, "x".repeat(OUTPUT_CAP), false);
    const [only] = record.snapshot().calls;
    expect([only!.model, only!.thinking, only!.text.length]).toEqual(["m/three", "", OUTPUT_CAP]);
    record.append(third, "yz", false);
    expect(record.snapshot().calls[0]!.text.length).toBe(OUTPUT_CAP);
    expect(record.snapshot().calls[0]!.text.endsWith("xyz")).toBe(true);
  });

  it("is never broken by a listener that throws, and lets its listeners go when it ends", () => {
    const record = new OutputRecord();
    const heard: string[] = [];
    record.listen(() => {
      throw new Error("gone");
    });
    record.listen((e) => heard.push(e.type));
    const id = record.startCall(null, "m/one")!;
    record.append(id, "text", false);
    record.end();
    expect(heard).toEqual(["call", "delta", "end"]);
    record.end();
    expect(heard).toEqual(["call", "delta", "end"]);
  });
});
