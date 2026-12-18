import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getChangeOffer, requestCopyChange, undoAllCopyChanges, type ChangeOffer, type FixProposal } from "./api.ts";
import { ConfirmButton } from "./Confirm.tsx";
import { BeforeTip, ChangeMark, ChangesList, highlightsNow, marksByBlock, TakenOutHighlights } from "./CopyChanges.tsx";
import { ChangesLine, FixProposalView } from "./FixText.tsx";
import { asksForChange, ChangeOfferRow, ChangeTurn, CleanUpRow, SendButton, sendsAs } from "./SpaceTutor.tsx";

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
    const changes = [
      "keep only the English",
      "drop the sidebar",
      "can you fix the broken table in section 3",
      "remove the Arabic translation",
      "Please take out the cookie line",
      "put the methods after the results",
      "In section 2, merge the two paragraphs cut in half",
      // A clean-up (RT5).
      "Clean up this copy",
      "clean up the tables in section 2",
      "tidy this up",
      "Tidy up.",
      "clean section 2",
      "remove the Persian",
      "please clean the text",
    ];
    for (const asked of changes) expect(asksForChange(asked), asked).toBe(true);
    // About the reading, not asking to change it: a change word inside a question, or anywhere but at the start.
    const questions = [
      "Why did the authors remove outliers?",
      "What does 'drop-out' mean here?",
      "How do I fix my sleep schedule?",
      "Does the study split participants into groups?",
      "Explain how memories merge during sleep",
      "Is it better to move or to rest after learning?",
      "What is this about?",
      "Explain the removal of outliers",
      "Why did the author drop the second hypothesis?",
      "How do they fix the sample size problem?",
      "What does merge sort do here?",
      "Why did participants move to the city?",
      "What is a split-brain patient?",
      "How does sleep make memories stick before the exam?",
      // Cleaning words that ask nothing of the copy.
      "Clean energy and the grid",
      "What is clean energy?",
      "Is this text clean?",
      "How did they clean the data in section 2?",
      "The author wants to tidy up the argument",
      "Why is clean sleep hygiene important?",
    ];
    for (const asked of questions) expect(asksForChange(asked), asked).toBe(false);
    // A question that asks the tutor to do it is one.
    expect(asksForChange("What could you do: can you drop the sidebar?")).toBe(true);
  });

  it("is sent as a clean-up only when it asks for one in general; anything else is a question", () => {
    for (const asked of ["  clean up this copy ", "Clean up this copy", "tidy this up", "Tidy up.", "please clean the text", "clean section 2", "clean up sections 2 and 3"]) {
      expect(sendsAs(asked, false, true), asked).toBe("clean-up");
    }
    // A passage attached, or no document open: a question.
    expect(sendsAs("clean up this copy", true, true)).toBe("question");
    expect(sendsAs("clean up this copy", false, false)).toBe("question");
    // Asks for more than a clean-up in general: Ask asks it, and Propose this change is offered beside it.
    for (const asked of ["clean up the tables in section 2", "clean page 3", "drop the sidebar", "remove the Persian", "keep only the English"]) {
      expect(sendsAs(asked, false, true), asked).toBe("question");
    }
    expect(asksForChange("clean page 3")).toBe(true);
    // Questions about the text stay questions.
    const questions = [
      "Can you explain what the text says about split infinitives?",
      "Where does the text put the emphasis?",
      "In section 3, how do they join the two tables?",
      "Does the text fix the sample size?",
      "Is the text right to drop the outliers?",
      "What could you remove from section 2 without losing the argument?",
      "Could you put section 2 in simpler words?",
      "Put simply, what does section 2 argue?",
      "Does the translation drop any meaning?",
      "The text says the data should be clean.",
      "What is this about?",
    ];
    for (const asked of questions) expect(sendsAs(asked, false, true), asked).toBe("question");
  });

  it("sends a clean-up with Clean up, its cost in the row above the box, and a question with Ask", () => {
    const estimate = { tokens: [1000, 2000], costUsd: [0.01, 0.02], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/claude" } } as unknown as NonNullable<ChangeOffer["estimate"]>;
    const offer: ChangeOffer = { estimate, model: "anthropic/claude", calls: 1, scope: "the whole copy", tooLong: false };
    expect(renderToStaticMarkup(<SendButton cleaning={false} disabled={false} />)).toBe('<button type="submit" class="btn">Ask</button>');
    expect(renderToStaticMarkup(<SendButton cleaning disabled={false} />)).toMatch(/^<button type="submit" class="btn"[^>]*>Clean up<\/button>$/);
    const row = renderToStaticMarkup(<CleanUpRow offer={offer} read />);
    expect(row).toContain("the tutor proposes a clean-up of your copy; nothing changes until you say so.");
    expect(row).toMatch(/<span class="ask-cost" title="[^"]+">≈[^<]+<\/span>/);
    // Not read yet for these words: "≈ …"; none to be had: it says so.
    expect(renderToStaticMarkup(<CleanUpRow offer={null} read={false} />)).toContain('<span class="ask-cost">≈ …</span>');
    expect(renderToStaticMarkup(<CleanUpRow offer={{ ...offer, estimate: null }} read />)).toContain("The estimate couldn&#x27;t be worked out.");
    expect(renderToStaticMarkup(<CleanUpRow offer={null} read />)).toContain("The estimate couldn&#x27;t be worked out.");
    // A clean-up of a section names it.
    expect(renderToStaticMarkup(<CleanUpRow offer={{ ...offer, scope: "section 2, “Methods”" }} read />)).toContain("a clean-up of section 2, “Methods”;");
  });

  it("offers Propose this change beside Ask, with what it is asked of and its cost, or says to name a section", () => {
    const estimate = { tokens: [1000, 2000], costUsd: [0.01, 0.02], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/claude" } } as unknown as NonNullable<ChangeOffer["estimate"]>;
    const offer: ChangeOffer = { estimate, model: "anthropic/claude", calls: 1, scope: "section 3, “Results”", tooLong: false };
    const onPropose = vi.fn();
    const row = ChangeOfferRow({ offer, read: true, busy: false, onPropose });
    const html = renderToStaticMarkup(row);
    expect(html).toContain("The tutor proposes a change to section 3, “Results”; nothing changes until you say so.");
    expect(html).toContain("Propose this change");
    expect(html).toContain('class="ask-cost"');
    elementsOf<{ onClick: () => void }>(row, "button")[0]!.props.onClick();
    expect(onPropose).toHaveBeenCalledTimes(1);
    // Read for earlier words: kept on screen, unpriced, and can't be sent until read for these.
    const stale = ChangeOfferRow({ offer, read: false, busy: false, onPropose });
    expect(renderToStaticMarkup(stale)).toContain('<span class="ask-cost">≈ …</span>');
    expect(elementsOf<{ disabled: boolean }>(stale, "button")[0]!.props.disabled).toBe(true);
    const tooLong = renderToStaticMarkup(<ChangeOfferRow offer={{ ...offer, estimate: null, calls: 45, scope: "the whole copy", tooLong: true }} read busy={false} onPropose={onPropose} />);
    expect(tooLong).toContain("Too long to change at once; name a section.");
    expect(tooLong).not.toContain("<button");
  });

  it("asks what a change would cost with the request and the block being read", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      sent.push(path);
      return Response.json({ offer: null });
    });
    expect(await getChangeOffer(7, "drop the sidebar & ads", 4)).toBeNull();
    expect(sent).toEqual(["/api/library/7/changes/estimate?request=drop%20the%20sidebar%20%26%20ads&at=4"]);
    vi.unstubAllGlobals();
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
    // A part whose reply couldn't be read is said beside the count.
    const missed = renderToStaticMarkup(<FixProposalView proposal={{ ...PROPOSAL, missed: "Part of the copy wasn't read (blocks 0 to 19); ask again for it." }} busy={false} onMake={() => {}} onClose={() => {}} />);
    expect(missed).toMatch(/from 10 paragraphs, asked of the whole copy\.<\/p><p class="hint" role="status">Part of the copy wasn&#x27;t read \(blocks 0 to 19\); ask again for it\.<\/p>/);
    expect(html).not.toContain("wasn&#x27;t read");
  });

  it("asks with the request and the block being read, and nothing else; Stop aborts the request", async () => {
    const sent: { path: string; body: unknown; signal: AbortSignal | null }[] = [];
    vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
      sent.push({ path, body: JSON.parse(String(init.body)), signal: init.signal ?? null });
      return Response.json({ proposal: PROPOSAL });
    });
    expect(await requestCopyChange(7, "keep only the English", 12)).toEqual(PROPOSAL);
    expect(sent).toEqual([{ path: "/api/library/7/changes/request", body: { request: "keep only the English", at: 12 }, signal: null }]);
    const stop = new AbortController();
    await requestCopyChange(7, "Clean up this copy", null, stop.signal);
    expect(sent[1]!.signal).toBe(stop.signal);
    vi.unstubAllGlobals();
  });

  it("shows in the conversation: the words, the tutor reading (the box's Stop stops it), then the proposal with Make it", () => {
    const on = { onMake: vi.fn(), onClose: vi.fn() };
    const html = renderToStaticMarkup(<ChangeTurn request="Clean up this copy" proposal={null} making={false} {...on} />);
    expect(html).toContain('<div class="bubble user">Clean up this copy</div>');
    expect(html).toMatch(/class="tutor-reading" role="status">.*Reading the document/);
    expect(html).not.toContain("Make it");
    expect(html).not.toContain("<button");
    const ready = renderToStaticMarkup(<ChangeTurn request="Clean up this copy" proposal={PROPOSAL} making={false} {...on} />);
    expect(ready).toContain("Takes out text in another script from 10 paragraphs, asked of the whole copy.");
    expect(ready).toContain("Make it");
    expect(ready).not.toContain("Reading the document");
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
