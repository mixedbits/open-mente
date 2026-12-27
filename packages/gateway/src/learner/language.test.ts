import type { Model } from "@openclaw/ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withBuildRecord } from "../models/build-record.ts";
import { resolveProvider } from "../models/providers.ts";
import { createStreamer, streamText } from "../models/runtime.ts";
import { Store } from "../state/store.ts";
import { withUsage } from "../usage/scope.ts";
import { setLanguageStore } from "./language.ts";

// What reaches a provider: through the library, and Claude's asked directly.
const sent = vi.hoisted((): (string | undefined)[] => []);
const answer = vi.hoisted(() => async function* (_model: unknown, context: { systemPrompt?: string }) {
  sent.push(context.systemPrompt);
  yield { type: "done", reason: "stop" };
});
vi.mock("@openclaw/ai", () => ({ createApiRegistry: () => ({}), createLlmRuntime: () => ({ streamSimple: answer }) }));
vi.mock("@openclaw/ai/providers", () => ({ registerBuiltInApiProviders: () => {} }));
vi.mock("../models/live.ts", () => ({ heldBack: (model: Model) => model.provider === "anthropic", streamAnthropic: answer }));

const RULE = "Language: write in American English (en-US)";
let store: Store;
const ask = (provider: string, systemPrompt?: string) =>
  streamText(createStreamer(), { provider: resolveProvider(provider)!, modelId: "m", apiKey: "k" }, { ...(systemPrompt ? { systemPrompt } : {}), messages: [] }, () => {}, { live: true });

beforeEach(() => {
  sent.length = 0;
  store = new Store(":memory:");
  setLanguageStore(store);
});
afterEach(() => {
  setLanguageStore(undefined);
  store.close();
});

describe("the learner's language", () => {
  it("goes with every call, after its instructions, whichever way it is sent", async () => {
    await ask("openai", "You are a tutor."); // nobody set up yet
    store.saveProfile({ name: null, language: "en-US", timezone: "UTC", slots: [] });
    await ask("anthropic", "You are a tutor.");
    await ask("openai");
    expect(sent[0]!.startsWith(`You are a tutor.\n\n${RULE}`)).toBe(true);
    expect(sent[1]).toBe(sent[0]);
    expect(sent[2]!.startsWith(RULE)).toBe(true);
  });

  it("is still said for a goal deleted meanwhile", async () => {
    await withUsage({ goalId: "gone" }, () => ask("openai", "You are a tutor."));
    expect(sent[0]).toContain(RULE);
  });

  it("isn't in a build's record, so a prompt used again isn't told it twice", async () => {
    const { steps } = await withBuildRecord(() => ask("openai", "You write lessons."));
    expect(steps).toMatchObject([{ kind: "model", system: "You write lessons." }]);
    expect(sent[0]).toContain(RULE);
  });
});
