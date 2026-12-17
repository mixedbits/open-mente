import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BuildRecordView, ModelStep } from "./api.ts";
import { HowMadePanel, MadeLineView, RecordSteps } from "./HowMade.tsx";
import { currentVersion, LONG_TEXT, madeDate, promptText, shortened, splitMaterial, summaryLine } from "./howMade.ts";

// How a lesson or a roadmap was made (PX1).

const VERSION = { id: 4, version: 2, createdAt: "2026-12-17T15:00:00.000Z", model: "anthropic/claude-haiku-5-5", how: "fresh" };

const main: ModelStep = {
  kind: "model",
  label: "Write the lesson",
  purpose: "lesson",
  model: "anthropic/claude-haiku-5-5",
  system: "You write lessons.",
  messages: [{ role: "user", text: "Teach osmosis.\n<<<source Biology notes\nWater moves across a membrane.\nsource>>>\nJSON only." }],
  tokens: { input: 12_400, output: 3100, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0.031,
  status: "ok",
};

const RECORD: BuildRecordView = {
  ...VERSION,
  calls: 2,
  tokens: { input: 14_000, output: 3500, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0.04,
  steps: [
    main,
    { kind: "code", label: "Prove the worked examples", found: "3 of 3 proved right by code." },
    { ...main, label: "Write more check questions", purpose: "checks", system: "x".repeat(LONG_TEXT + 1), costUsd: 0.009 },
  ],
};

describe("the line under what a model made (PX1)", () => {
  it("says when and by which model, and links to how it was made", () => {
    const html = renderToStaticMarkup(<MadeLineView version={VERSION} what="lesson" onOpen={() => {}} />);
    expect(html).toContain(`Written ${madeDate(VERSION.createdAt)} by claude-haiku-5-5`);
    expect(html).toContain("How this was made");
    expect(renderToStaticMarkup(<MadeLineView version={VERSION} what="draft" onOpen={() => {}} />)).toContain("How this draft was made");
    expect(renderToStaticMarkup(<MadeLineView version={VERSION} what="roadmap" onOpen={() => {}} />)).toContain("How this roadmap was made");
    expect(madeDate(VERSION.createdAt)).toBe("Dec 17");
  });

  it("isn't shown for what was made before records were kept", () => {
    expect(currentVersion({ versions: [], current: null, record: null })).toBeNull();
    expect(currentVersion({ versions: [VERSION, { ...VERSION, id: 3, version: 1 }], current: 2, record: null })).toEqual(VERSION);
  });
});

describe("the page of how it was made (PX1)", () => {
  it("numbers the steps: model calls with their prompt, tokens and cost; checks by code with what they found", () => {
    const html = renderToStaticMarkup(<RecordSteps record={RECORD} />);
    expect(html).toContain("Built fresh · claude-haiku-5-5 · 2 calls · $0.04");
    expect(html).toContain("Copy the prompt");
    for (const part of ["Prompt", "Write the lesson", "12k in · 3.1k out", "$0.03", "Instructions", "Request", "Code", "Prove the worked examples", "3 of 3 proved right by code."]) expect(html).toContain(part);
    expect(html.match(/<li class="made-step">/g)).toHaveLength(3);
  });

  it("shows material closed, with what it is and how long, and long text cut until it is opened", () => {
    const html = renderToStaticMarkup(<RecordSteps record={RECORD} />);
    expect(html).toContain("source Biology notes · 5 words");
    expect(html).toContain("Show all of it");
    expect(html).not.toContain("x".repeat(LONG_TEXT + 1));
  });

  it("opens over the page, with its title and ways to close it: Back and ×", () => {
    const html = renderToStaticMarkup(<HowMadePanel target={{ kind: "lesson", id: "s1", what: "lesson" }} onClose={() => {}} />);
    expect(html).toMatch(/^<dialog class="modal"/);
    expect(html).toContain("How this lesson was made");
    expect(html).toContain("← Back to the lesson");
    expect(html).toContain('aria-label="Close"');
    expect(renderToStaticMarkup(<HowMadePanel target={{ kind: "plan", id: 3, what: "draft" }} onClose={() => {}} />)).toContain("How this draft was made");
  });
});

describe("a prompt's text (PX1)", () => {
  it("marks out fenced material, both ways the app fences it", () => {
    expect(splitMaterial(main.messages[0]!.text)).toEqual([
      { kind: "text", text: "Teach osmosis." },
      { kind: "material", label: "source Biology notes", text: "<<<source Biology notes\nWater moves across a membrane.\nsource>>>", words: 5 },
      { kind: "text", text: "JSON only." },
    ]);
    const planned = "Plan it.\n--- My syllabus (notes) ---\nUnit 1. Vectors.\n--- end of My syllabus ---";
    expect(splitMaterial(planned)[1]).toMatchObject({ kind: "material", label: "My syllabus (notes)", words: 3 });
    // A fence that never closes is just text.
    expect(splitMaterial("<<<source\nunclosed")).toEqual([{ kind: "text", text: "<<<source\nunclosed" }]);
  });

  it("cuts only long text", () => {
    expect(shortened("short")).toBeNull();
    const long = Array.from({ length: 40 }, (_, i) => `line ${i} ${"y".repeat(60)}`).join("\n");
    expect(shortened(long)).toMatchObject({ lines: 40 });
    expect(shortened(long)!.shown.split("\n")).toHaveLength(12);
  });

  it("copies the main step's instructions and request as text", () => {
    expect(promptText(main)).toBe(`Instructions:\nYou write lessons.\n\nRequest:\n${main.messages[0]!.text}\n`);
    expect(summaryLine({ ...RECORD, costUsd: null, calls: 1 })).toBe("Built fresh · claude-haiku-5-5 · 1 call");
  });
});
