import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestCopyChange, undoAllCopyChanges, type FixProposal } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { BeforeTip, ChangeMark, ChangesList, highlightsNow, marksByBlock, TakenOutHighlights } from "./CopyChanges.tsx";
import { ChangesLine, FixProposalView } from "./FixText.tsx";
import { asksForChange } from "./SpaceTutor.tsx";

// A changed copy (RT3): changes asked for in the conversation, the margin marks, highlights found again, the list of changes.

/** The elements of a type in what a component returned, without rendering the components inside it. */
function elementsOf<P>(node: ReactNode, type: unknown, found: ReactElement<P>[] = []): ReactElement<P>[] {
  if (Array.isArray(node)) {
    for (const child of node) elementsOf(child, type, found);
    return found;
  }
  if (!isValidElement(node)) return found;
  if (node.type === type) found.push(node as ReactElement<P>);
  return elementsOf((node.props as { children?: ReactNode }).children, type, found);
}

describe("a change asked for in the conversation", () => {
  it("is offered for a question that asks to change the copy, and not for another", () => {
    for (const asked of ["Keep only the English", "drop the sidebar", "Fix the broken table in section 3", "please remove the cookie line", "put the methods after the results", "turn these lines into a table"]) {
      expect(asksForChange(asked)).toBe(true);
    }
    for (const asked of ["What is this about?", "Why does sleep help memory?", "What should I know first?", "Explain the removal of outliers"]) {
      expect(asksForChange(asked)).toBe(false);
    }
  });

  const PROPOSAL: FixProposal = {
    version: "v1",
    from: 0,
    to: 9,
    reason: "The Arabic translation is set beside the English: I would take it out.",
    ops: Array.from({ length: 10 }, (_, i) => ({ op: "take_out", block: i, text: "النوم" })),
    outcomes: [
      ...Array.from({ length: 10 }, (_, i) => ({ line: `Takes out text in another script: “النوم ${i}”`, refused: null })),
      { line: "Take out a run of text (block 1)", refused: "Only whole sentences, repeated page text or text in another script can be taken out of a passage." },
    ],
    taken: ["النوم"],
    before: [],
    after: [],
    scope: "the whole copy",
    summary: "Takes out text in another script from 10 paragraphs",
    parts: [
      { before: [{ type: "paragraph", text: "Sleep helps. النوم يساعد." }], after: [{ type: "paragraph", text: "Sleep helps." }] },
      { before: [{ type: "paragraph", text: "النوم بعد التعلم" }], after: [] },
    ],
  };

  it("shows one proposal: what it changes, counted, each changed passage before and after, and what was refused", () => {
    const html = renderToStaticMarkup(<FixProposalView proposal={PROPOSAL} busy={false} onMake={() => {}} onClose={() => {}} />);
    expect(html).toContain("Takes out text in another script from 10 paragraphs, asked of the whole copy.");
    // The first lines, and the rest folded away.
    expect(html).toContain("<li>Takes out text in another script: “النوم 7”</li>");
    expect(html).toContain("<summary>2 more</summary>");
    expect(html.match(/class="fix-compare"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-label="Before".*Sleep helps\. النوم يساعد\..*aria-label="After".*Sleep helps\.<\/p>/s);
    expect(html).toContain("(taken out)");
    expect(html).toContain("Take out a run of text (block 1): Only whole sentences");
  });

  it("asks with the request and the block being read, and nothing else", async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ proposal: PROPOSAL });
    });
    expect(await requestCopyChange(7, "keep only the English", 12)).toEqual(PROPOSAL);
    expect(sent).toEqual([{ path: "/api/library/7/changes/request", body: { request: "keep only the English", at: 12 } }]);
    vi.unstubAllGlobals();
  });
});

describe("the margin marks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are a button by each changed block, which says what it is and shows nothing until pointed at or focused", () => {
    const html = renderToStaticMarkup(<ChangeMark before="Sleep helps. النوم يساعد." />);
    expect(html).toBe('<button type="button" class="change-mark" aria-label="Changed in your copy: what it read before"></button>');
    expect([...marksByBlock([{ block: 2, before: "A" }, { block: 5, before: "B" }])]).toEqual([[2, "A"], [5, "B"]]);
  });

  it("show what the passage read before, as a tooltip the mark is described by", () => {
    vi.stubGlobal("window", { innerWidth: 1200, innerHeight: 800 });
    const html = renderToStaticMarkup(<BeforeTip id="tip-1" at={{ x: 100, y: 40 }} before="Sleep helps. النوم يساعد." />);
    expect(html).toContain('id="tip-1" role="tooltip" class="change-mark-tip"');
    expect(html).toContain("Before the change");
    expect(html).toContain("<p>Sleep helps. النوم يساعد.</p>");
  });
});

describe("highlights on a changed copy", () => {
  const HIGHLIGHTS = [
    { id: 1, quote: "Sleep helps. النوم يساعد. It also" },
    { id: 2, quote: "النوم بعد التعلم" },
    { id: 3, quote: "recalled more words" },
  ];

  it("are marked at their words now, or kept apart when their passage was taken out; after Undo, as they were", () => {
    const { marked, takenOut } = highlightsNow(HIGHLIGHTS, [{ noteId: 1, quote: "Sleep helps. It also" }, { noteId: 2, quote: null }]);
    expect(marked).toEqual([{ id: 1, quote: "Sleep helps. It also" }, { id: 3, quote: "recalled more words" }]);
    expect(takenOut).toEqual([{ id: 2, quote: "النوم بعد التعلم" }]);
    // Undone: nothing had to be found again.
    expect(highlightsNow(HIGHLIGHTS, [])).toEqual({ marked: HIGHLIGHTS, takenOut: [] });
  });

  it("show one whose passage was taken out with its words, and that it is kept", () => {
    const html = renderToStaticMarkup(<TakenOutHighlights highlights={[{ id: 2, quote: "النوم بعد التعلم" }]} />);
    expect(html).toContain("<blockquote>النوم بعد التعلم</blockquote>");
    expect(html).toContain("Its passage was taken out of the copy. Your note is kept");
    expect(renderToStaticMarkup(<TakenOutHighlights highlights={[]} />)).toBe("");
  });
});

describe("the list of changes", () => {
  const CHANGES = [
    { id: 1, lines: ["Joins “exam- ple” into “example”"], madeAt: "2026-12-17T10:00:00Z" },
    { id: 2, lines: ["Takes out text in another script: “A”", "Takes out text in another script: “B”", "Takes out a paragraph: “C”", "Takes out a paragraph: “D”", "Takes out a paragraph: “E”", "Takes out a paragraph: “F”"], madeAt: "2026-12-17T11:00:00Z" },
  ];

  it("lists each change, newest first, by the tutor on the learner's click, with long ones folded", () => {
    const html = renderToStaticMarkup(<ChangesList changes={CHANGES} busy={false} onUndo={() => {}} onUndoAll={() => {}} onClose={() => {}} />);
    expect(html.indexOf("Takes out text in another script: “A”")).toBeLessThan(html.indexOf("Joins “exam- ple”"));
    expect(html.match(/by the tutor, on your click/g)).toHaveLength(2);
    expect(html).toContain("<summary>2 more</summary>");
    expect(html).toContain("The original stays as it is.");
    expect(renderToStaticMarkup(<ChangesList changes={[]} busy={false} onUndo={() => {}} onUndoAll={() => {}} onClose={() => {}} />)).toBe("");
  });

  it("has Undo for the last, and Undo all asked in the page first", () => {
    const onUndo = vi.fn();
    const onUndoAll = vi.fn();
    const list = ChangesList({ changes: CHANGES, busy: false, onUndo, onUndoAll, onClose: () => {} });
    const undo = elementsOf<{ onClick: () => void; children: ReactNode }>(list, "button").find((b) => b.props.children === "Undo the last")!;
    undo.props.onClick();
    expect(onUndo).toHaveBeenCalledTimes(1);
    const [all] = elementsOf<{ ask: string; yes: string; onConfirm: () => void }>(list, ConfirmButton);
    expect(all!.props.ask).toBe("Undo all 2 changes, back to the copy as first read?");
    expect(all!.props.yes).toBe("Undo all");
    expect(onUndoAll).not.toHaveBeenCalled();
    all!.props.onConfirm();
    expect(onUndoAll).toHaveBeenCalledTimes(1);
  });

  it("is opened from the copy's line", () => {
    const html = renderToStaticMarkup(<ChangesLine changes={CHANGES} busy={false} onUndo={() => {}} onList={() => {}} />);
    expect(html).toContain("2 changes made to it.");
    expect(html).toContain(">See them</button>");
  });

  it("Undo all names the copy it undoes, and says when it was changed elsewhere", async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ ok: false, error: "conflict", message: "Changed elsewhere; reload to see it." }, { status: 409 });
    });
    await expect(undoAllCopyChanges(7, "v2")).rejects.toThrow("Changed elsewhere; reload to see it.");
    expect(sent).toEqual([{ path: "/api/library/7/changes/undo-all", body: { version: "v2" } }]);
    vi.unstubAllGlobals();
  });
});
