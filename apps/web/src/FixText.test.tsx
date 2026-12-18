import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { undoCopyChange, type FixProposal } from "./api.ts";
import { blocksInWords, changeSummary, ChangesLine, FixProposalView } from "./FixText.tsx";

// Fix the text (RT2): the tutor's proposal before and after, Make it, and Undo.

const PROPOSAL: FixProposal = {
  version: "abc",
  from: 1,
  to: 4,
  reason: "A running head sits inside the paragraph, and the table came out as lines.",
  ops: [{ op: "take_out", block: 1, text: "Journal of Sleep Research" }, { op: "table", blocks: [2, 3, 4], head: 1, rows: [["Place", "Mass"], ["Alaska", "79 kg"]] }],
  outcomes: [
    { line: "Takes out page furniture: “Journal of Sleep Research”", refused: null },
    { line: "Rebuilds 3 blocks as a table of 2 rows and 2 columns", refused: null },
    { line: "Take out page furniture (block 1)", refused: "A run with “not” in it can't be taken out of a sentence: that would change what it says." },
  ],
  taken: ["Journal of Sleep Research"],
  before: [
    { type: "paragraph", text: "Sleep helps. Journal of Sleep Research The effect was not found." },
    { type: "paragraph", text: "Place Mass" },
    { type: "paragraph", text: "Alaska 79 kg" },
  ],
  after: [
    { type: "paragraph", text: "Sleep helps. The effect was not found." },
    { type: "table", text: "| Place | Mass |\n|---|---|\n| Alaska | 79 kg |" },
  ],
};

/** The buttons in what a component returned, by their text. */
function buttons(node: ReactNode, found: Map<string, ReactElement<{ onClick: () => void; disabled?: boolean }>> = new Map()) {
  if (Array.isArray(node)) {
    for (const child of node) buttons(child, found);
    return found;
  }
  if (!isValidElement(node)) return found;
  const props = node.props as { children?: ReactNode };
  if (node.type === "button") found.set(renderToStaticMarkup(<>{props.children}</>), node as ReactElement<{ onClick: () => void }>);
  if (typeof node.type === "function") return buttons((node.type as (p: unknown) => ReactNode)(node.props), found);
  return buttons(props.children, found);
}

describe("a proposed fix (RT2)", () => {
  it("shows the tutor's words, the change before and after, what it takes out and what was refused", () => {
    const html = renderToStaticMarkup(<FixProposalView proposal={PROPOSAL} busy={false} onMake={() => {}} onClose={() => {}} />);
    expect(html).toContain("A running head sits inside the paragraph");
    expect(html).toContain("A change for your copy");
    expect(html).toContain("3 paragraphs become 1 paragraph and 1 table.");
    expect(html).toContain("<li>Takes out page furniture: “Journal of Sleep Research”</li>");
    expect(html).toMatch(/aria-label="Before".*Sleep helps\. Journal of Sleep Research The effect was not found\./s);
    expect(html).toMatch(/aria-label="After".*Sleep helps\. The effect was not found\..*<pre class="fix-block">\| Place \| Mass \|/s);
    expect(html).toContain("Taken out: “Journal of Sleep Research”");
    expect(html).toContain("Take out page furniture (block 1): A run with “not” in it can&#x27;t be taken out");
  });

  it("makes the change only on Make it, and offers only Close when nothing passed the checks", () => {
    const onMake = vi.fn();
    const onClose = vi.fn();
    const found = buttons(FixProposalView({ proposal: PROPOSAL, busy: false, onMake, onClose }));
    expect([...found.keys()]).toEqual(["Not now", "Make it"]);
    expect(onMake).not.toHaveBeenCalled();
    found.get("Make it")!.props.onClick();
    expect(onMake).toHaveBeenCalledTimes(1);
    found.get("Not now")!.props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);

    const nothing = { ...PROPOSAL, ops: [], outcomes: PROPOSAL.outcomes.slice(2), reason: "The text already reads as the author wrote it." };
    const html = renderToStaticMarkup(<FixProposalView proposal={nothing} busy={false} onMake={onMake} onClose={onClose} />);
    expect(html).not.toContain("Make it");
    expect(html).not.toContain("A change for your copy");
    expect(html).toContain(">Close</button>");
    expect(renderToStaticMarkup(<FixProposalView proposal={PROPOSAL} busy onMake={onMake} onClose={onClose} />)).toMatch(/<button[^>]*disabled=""[^>]*>Making it…<\/button>/);
  });

  it("counts blocks in words", () => {
    expect(blocksInWords([])).toBe("nothing");
    expect(blocksInWords([{ type: "heading", text: "A" }])).toBe("1 heading");
    expect(blocksInWords([{ type: "paragraph", text: "A" }, { type: "heading", text: "B" }, { type: "item", text: "C" }, { type: "paragraph", text: "D" }])).toBe("2 paragraphs, 1 heading and 1 list item");
    expect(changeSummary({ before: [{ type: "paragraph", text: "A" }], after: [] })).toBe("1 paragraph becomes nothing");
  });
});

describe("the copy's changes (RT2)", () => {
  const CHANGES = [{ id: 1, lines: ["Joins “exam- ple” into “example”"], madeAt: "2026-12-17T10:00:00Z" }, { id: 2, lines: ["Repairs “â€™” to “’”"], madeAt: "2026-12-17T10:05:00Z" }];

  it("says how many there are, with Undo for the last", () => {
    const html = renderToStaticMarkup(<ChangesLine changes={CHANGES} busy={false} onUndo={() => {}} />);
    expect(html).toContain("2 changes made to it.");
    expect(html).toContain('title="Repairs “â€™” to “’”"');
    expect(html).toContain(">Undo</button>");
    const onUndo = vi.fn();
    buttons(ChangesLine({ changes: CHANGES, busy: false, onUndo })).get("Undo")!.props.onClick();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(renderToStaticMarkup(<ChangesLine changes={[]} busy={false} onUndo={() => {}} />)).toBe("");
  });
});

describe("Undo (RT2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the copy it undoes, and says when it was changed elsewhere", async () => {
    const sent: { path: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      sent.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ ok: false, error: "conflict", message: "Changed elsewhere; reload to see it." }, { status: 409 });
    });
    await expect(undoCopyChange(7, "v1")).rejects.toThrow("Changed elsewhere; reload to see it.");
    expect(sent).toEqual([{ path: "/api/library/7/changes/undo", body: { version: "v1" } }]);
  });
});
