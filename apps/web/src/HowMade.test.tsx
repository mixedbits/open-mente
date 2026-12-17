import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BuildRecordView, ModelStep, PracticeItem } from "./api.ts";
import { HowMadePanel, MadeLineView, RecordSteps } from "./HowMade.tsx";
import { currentVersion, LONG_TEXT, madeDate, promptText, shortened, splitMaterial, summaryLine, type MadeTarget } from "./howMade.ts";
import { batchesOf, batchStartingAt } from "./batches.ts";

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

  it("says a fresh build was made from the instructions changed in Settings, and when (PX5)", () => {
    const yours = { ...main, template: { whose: "yours" as const, kind: "lesson", name: "lesson", changedAt: "2026-12-17T12:00:00.000Z" } };
    const fresh = { ...RECORD, costUsd: null, calls: 1, steps: [yours] };
    expect(summaryLine(fresh)).toBe("Built fresh, from your lesson prompt (changed Dec 17) · claude-haiku-5-5 · 1 call");
    // The app's own says nothing more; a version sent the same as last time sent what was stored.
    const app = { ...main, template: { whose: "app" as const, kind: "lesson", name: "lesson" } };
    expect(summaryLine({ ...fresh, steps: [app] })).toBe("Built fresh · claude-haiku-5-5 · 1 call");
    expect(summaryLine({ ...fresh, how: "same" })).toBe("Same as last time · claude-haiku-5-5 · 1 call");
  });
});

/** The first button in what a component returned. */
function buttonIn(node: ReactNode): ReactElement<{ onClick: () => void }> | null {
  if (!isValidElement(node)) return null;
  if (node.type === "button") return node as ReactElement<{ onClick: () => void }>;
  const children = (node.props as { children?: ReactNode }).children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = buttonIn(child);
    if (found) return found;
  }
  return null;
}

describe("the line on everything else a model made (PX2)", () => {
  it("says these for what is many, this for what is one", () => {
    for (const what of ["problems", "additions", "goals", "resources"] as const) {
      expect(renderToStaticMarkup(<MadeLineView version={VERSION} what={what} onOpen={() => {}} />)).toContain("How these were made");
    }
    for (const what of ["worksheet", "checkpoint", "check", "syllabus", "question"] as const) {
      expect(renderToStaticMarkup(<MadeLineView version={VERSION} what={what} onOpen={() => {}} />)).toContain("How this was made");
    }
  });

  it("opens the page of how it was made", () => {
    const onOpen = vi.fn();
    buttonIn(MadeLineView({ version: VERSION, what: "problems", onOpen }))!.props.onClick();
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("names the page by what it was opened from, and goes back to it", () => {
    const cases: [MadeTarget, string, string][] = [
      [{ kind: "practice", id: 7, what: "problems" }, "How these problems were made", "← Back to the problems"],
      [{ kind: "worksheet", id: "w1", what: "worksheet" }, "How this worksheet was made", "← Back to the worksheet"],
      [{ kind: "checkpoint", id: "a1", what: "check" }, "How this check was made", "← Back to the check"],
      [{ kind: "extension", id: 3, what: "additions" }, "How these additions were made", "← Back to the additions"],
      [{ kind: "space_goals", id: "paper", what: "goals" }, "How these goals were made", "← Back to the goals"],
      [{ kind: "suggestions", id: 12, what: "resources" }, "How these resources were made", "← Back to the resources"],
      [{ kind: "syllabus", id: "sf1", what: "syllabus" }, "How this syllabus was made", "← Back to the syllabus"],
      [{ kind: "connection", id: 4, what: "question" }, "How this question was made", "← Back to the question"],
    ];
    for (const [target, title, back] of cases) {
      const html = renderToStaticMarkup(<HowMadePanel target={target} onClose={() => {}} />);
      expect(html).toContain(title);
      expect(html).toContain(back);
    }
  });

  it("puts a batch's line above its first problem only, and none above problems made before records were kept", () => {
    const item = (id: string, recordId: number | null) => ({ id, recordId }) as PracticeItem;
    const items = [item("old", null), item("a", 4), item("b", 4), item("c", 9)];
    expect(items.map((_, i) => batchStartingAt(items, i))).toEqual([null, 4, null, 9]);
    expect(batchStartingAt([{ id: "x" } as PracticeItem], 0)).toBeNull();
  });

  it("groups suggested resources by the call that made them, each group with its own line", () => {
    const source = (id: number, recordId: number | null) => ({ id, recordId });
    const groups = batchesOf([source(1, null), source(2, 5), source(3, 5), source(4, 8)]);
    expect(groups.map((g) => [g.recordId, g.items.map((s) => s.id)])).toEqual([
      [null, [1]],
      [5, [2, 3]],
      [8, [4]],
    ]);
    expect(batchesOf([])).toEqual([]);
  });
});
