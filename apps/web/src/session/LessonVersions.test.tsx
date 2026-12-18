import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../api.ts";
import type { Estimate, LessonVersion, SessionView } from "../api.ts";
import { TutorDrawer, type TutorMessage } from "../TutorDrawer.tsx";
import { ChangeLine, undoTarget, VersionsList } from "./LessonVersions.tsx";

// The lesson's tutor changes the lesson (LC1): the line under a reply that changed it, the versions, and the calls.

afterEach(() => vi.unstubAllGlobals());

type Clickable = ReactElement<{ onClick?: () => void; children?: ReactNode; disabled?: boolean }>;

/** Every element in a tree made without rendering (these have no hooks). */
function elementsIn(node: ReactNode): Clickable[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!isValidElement(node)) return [];
  const element = node as Clickable;
  return [element, ...elementsIn(element.props.children)];
}

/** The button whose words are these. */
function button(tree: ReactNode, words: string): Clickable {
  const found = elementsIn(tree).find((e) => e.type === "button" && elementsIn(e.props.children).length === 0 && String(e.props.children).trim() === words);
  if (!found) throw new Error(`no ${words} button`);
  return found;
}

const VERSIONS: LessonVersion[] = [
  { n: 1, kind: "built", asked: null, summary: "As built", fromN: null, madeAt: "2026-12-17T10:00:00Z" },
  { n: 2, kind: "change", asked: "explain section 2 more simply", summary: "Simplified section 2", fromN: null, madeAt: "2026-12-17T10:05:00Z" },
  { n: 3, kind: "change", asked: "use metric units", summary: "Metric units throughout", fromN: null, madeAt: "2026-12-17T10:09:00Z" },
];

describe("the line under a reply that changed the lesson", () => {
  it("says what it did, with Undo and Versions, while it is the latest change; Undo brings back the version before it", () => {
    const onUndo = vi.fn();
    const onVersions = vi.fn();
    const line = ChangeLine({ change: { n: 3, summary: "Metric units throughout" }, latest: 3, busy: false, error: null, onUndo, onVersions });
    const html = renderToStaticMarkup(line);
    expect(html).toContain("Metric units throughout");
    button(line, "Undo").props.onClick!();
    button(line, "Versions").props.onClick!();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onVersions).toHaveBeenCalledTimes(1);
    expect(undoTarget({ n: 3, summary: "" })).toBe(2);
  });

  it("an earlier change has no Undo, only Versions (it is brought back from the list)", () => {
    const html = renderToStaticMarkup(<ChangeLine change={{ n: 2, summary: "Simplified section 2" }} latest={3} busy={false} error={null} onUndo={() => {}} onVersions={() => {}} />);
    expect(html).not.toContain("Undo");
    expect(html).toContain(">Versions</button>");
  });

  it("shows under the reply in the tutor's conversation, and the send button shows the estimate that covers a change", () => {
    const messages: TutorMessage[] = [
      { role: "user", text: "use metric units", ts: "" },
      { role: "assistant", text: "Done: everything is in metres now.", ts: "", change: { n: 3, summary: "Metric units throughout" } },
    ];
    const estimate: Estimate = { tokens: [3000, 19000], costUsd: [0.01, 0.12], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/a-model" } };
    const html = renderToStaticMarkup(
      <TutorDrawer
        initial={messages}
        send={async () => {}}
        slug="g"
        onGoalStarted={() => {}}
        onOpenGoal={() => {}}
        open
        onClose={() => {}}
        quote={null}
        onClearQuote={() => {}}
        onRestoreQuote={() => {}}
        estimate={estimate}
        renderChange={(c) => <ChangeLine change={c} latest={3} busy={false} error={null} onUndo={() => {}} onVersions={() => {}} />}
      />,
    );
    expect(html).toMatch(/everything is in metres now\.[\s\S]*Metric units throughout[\s\S]*Undo/);
    expect(html).toContain("≈ $0.01–0.12 a reply");
  });
});

describe("the list of versions", () => {
  it("newest first: each can be viewed, every one but the current restored (the original too)", () => {
    const onView = vi.fn();
    const onRestore = vi.fn();
    const list = VersionsList({ versions: VERSIONS, busy: false, onView, onRestore });
    const html = renderToStaticMarkup(list);
    expect(html.indexOf("Version 3: Metric units throughout")).toBeLessThan(html.indexOf("Version 1: As built"));
    expect(html).toContain('title="You asked: “use metric units”"');
    expect(html.match(/>View</g)).toHaveLength(3);
    expect(html.match(/>Restore</g)).toHaveLength(2);
    expect(html).toMatch(/Metric units throughout[^]*now/);
    const restores = elementsIn(list).filter((e) => e.type === "button" && String(e.props.children).trim() === "Restore");
    restores.at(-1)!.props.onClick!();
    expect(onRestore).toHaveBeenCalledWith(1);
    button(list, "View").props.onClick!();
    expect(onView).toHaveBeenCalledWith(3);
  });
});

describe("the calls", () => {
  const sse = (events: [string, unknown][]) => new Response(events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

  it("a change in the tutor's reply is said to be in the making, then reaches the page with the lesson as it is now", async () => {
    const session = { id: "s1", versions: VERSIONS } as unknown as SessionView;
    vi.stubGlobal("fetch", async () => sse([["delta", { text: "Done." }], ["changing", {}], ["change", { version: VERSIONS[2], versions: 3, session }], ["done", {}]]));
    const words: string[] = [];
    const onChange = vi.fn();
    const onChanging = vi.fn();
    await api.askTutor("s1", "use metric units", (d) => words.push(d), undefined, false, undefined, null, false, false, onChange, onChanging);
    expect(words).toEqual(["Done."]);
    // "Making the change" shows while it is proved, after the words stop.
    expect(onChanging).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ n: 3, summary: "Metric units throughout" }, session);
  });

  it("Stop: a reply stopped before its change came brings no change", async () => {
    const stop = new AbortController();
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit) => {
      stop.abort();
      if (init.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      return sse([]);
    });
    const onChange = vi.fn();
    await expect(api.askTutor("s1", "shorter", () => {}, stop.signal, false, undefined, null, false, false, onChange)).rejects.toThrow();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Undo and Restore ask for a version back, with the latest the page knew of", async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      sent.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json({ session: {}, n: 1, lesson: {} });
    });
    await api.restoreVersion("s1", 2, 3, true);
    await api.restoreVersion("s1", 1, 4);
    await api.lessonVersion("s1", 1);
    expect(sent).toEqual([
      { path: "/api/sessions/s1/restore", body: { n: 2, latest: 3, undo: true } },
      { path: "/api/sessions/s1/restore", body: { n: 1, latest: 4 } },
      { path: "/api/sessions/s1/versions/1", body: null },
    ]);
  });
});
