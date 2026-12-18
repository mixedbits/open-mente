import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCleanUpOffer, leaveCopyChanges, replayCopyChanges, startCleanUp, stopCleanUp, type ChangeOffer, type CleanUpStatus, type FixProposal, type ReplayOffer } from "./api.ts";
import { FixProposalView } from "./FixText.tsx";
import { CleanUpAsk, CleanUpLine, GENERAL_CLEAN_UP, partsDone, priceCleanUp, ReplayOfferView, scopeLine } from "./CleanUp.tsx";

// The whole copy cleaned up, and a new copy (RT4): the copy's line, its estimate, Cancel, the proposal, and the old
// copy's changes offered again.

/** The buttons in what a component returned, by their text, without rendering the components inside it. */
function buttons(node: ReactNode, found: Map<string, ReactElement<{ onClick: () => void; disabled?: boolean }>> = new Map()) {
  if (Array.isArray(node)) {
    for (const child of node) buttons(child, found);
    return found;
  }
  if (!isValidElement(node)) return found;
  const props = node.props as { children?: ReactNode };
  if (node.type === "button") found.set(renderToStaticMarkup(<>{props.children}</>).replace(/<span.*<\/span>/, ""), node as ReactElement<{ onClick: () => void }>);
  return buttons(props.children, found);
}

const estimate = { tokens: [1000, 2000], costUsd: [0.01, 0.02], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/claude" } } as unknown as NonNullable<ChangeOffer["estimate"]>;
const OFFER: ChangeOffer = { estimate, model: "anthropic/claude", calls: 12, scope: "the whole copy", tooLong: false };
const PROPOSAL: FixProposal = {
  version: "v1",
  from: 0,
  to: 40,
  reason: "Running heads came in with the text.",
  ops: [
    { op: "take_out", block: 1, text: "Journal of Sleep 12" },
    { op: "remove", block: 4 },
  ],
  outcomes: [],
  taken: [],
  before: [],
  after: [],
};
const handlers = () => ({ onOpen: vi.fn(), onCancel: vi.fn(), onSee: vi.fn(), onLeave: vi.fn() });

afterEach(() => vi.unstubAllGlobals());

describe("Clean up this copy, in the copy's line", () => {
  it("is offered with its estimate", () => {
    const on = handlers();
    const line = CleanUpLine({ offer: OFFER, status: null, ...on });
    const html = renderToStaticMarkup(line);
    expect(html).toMatch(/Clean up this copy<\/button><span class="ask-cost" title="[^"]+">≈[^<]+<\/span>/);
    buttons(line).get("Clean up this copy")!.props.onClick();
    expect(on.onOpen).toHaveBeenCalledTimes(1);
    // No price shown when there is none to give: no model, or too long for one clean-up (the form says why).
    expect(renderToStaticMarkup(<CleanUpLine offer={null} status={null} {...on} />)).not.toContain("ask-cost");
    expect(renderToStaticMarkup(<CleanUpLine offer={{ ...OFFER, estimate: null, tooLong: true }} status={null} {...on} />)).not.toContain("ask-cost");
  });

  it("says how far it is while it runs, with Cancel", () => {
    const on = handlers();
    const running: CleanUpStatus = { state: "running", done: 3, total: 12, instructions: null };
    const line = CleanUpLine({ offer: OFFER, status: running, ...on });
    expect(renderToStaticMarkup(line)).toContain("Cleaning up your copy: 3 of 12 parts.");
    buttons(line).get("Cancel")!.props.onClick();
    expect(on.onCancel).toHaveBeenCalledTimes(1);
    expect(partsDone({ ...running, done: 0, total: 0 })).toBe("starting");
  });

  it("says a clean-up is ready, which opens its proposal, or can be left", () => {
    const on = handlers();
    const line = CleanUpLine({ offer: OFFER, status: { state: "ready", proposal: PROPOSAL, instructions: null }, ...on });
    expect(renderToStaticMarkup(line)).toContain("A clean-up is ready: 2 changes.");
    buttons(line).get("See it")!.props.onClick();
    expect(on.onSee).toHaveBeenCalledTimes(1);
    buttons(line).get("Leave it")!.props.onClick();
    expect(on.onLeave).toHaveBeenCalledTimes(1);
    const nothing = renderToStaticMarkup(<CleanUpLine offer={OFFER} status={{ state: "ready", proposal: { ...PROPOSAL, ops: [] }, instructions: null }} {...on} />);
    expect(nothing).toContain("The clean-up found nothing to change.");
    expect(nothing).not.toContain("See it");
    const failed = renderToStaticMarkup(<CleanUpLine offer={OFFER} status={{ state: "failed", error: "The model is busy.", instructions: null }} {...on} />);
    expect(failed).toContain("The clean-up failed: The model is busy.");
  });
});

describe("what to clean", () => {
  const ask = (props: Partial<Parameters<typeof CleanUpAsk>[0]> = {}) =>
    CleanUpAsk({ instructions: "", asked: "", offer: OFFER, busy: false, onChange: () => {}, onStart: () => {}, onClose: () => {}, ...props });

  it("says what a general clean-up does, never the author's own text, and starts with its estimate", () => {
    const onStart = vi.fn();
    const form = ask({ onStart });
    const html = renderToStaticMarkup(form);
    expect(html).toContain(GENERAL_CLEAN_UP.replace("author's", "author&#x27;s"));
    expect(GENERAL_CLEAN_UP).toContain("The author's own text stays as it is.");
    expect(html).toContain("Goes through your copy section by section, in 12 parts, a call each.");
    expect(html).toMatch(/Clean up this copy<span class="ask-cost" title="[^"]+">≈[^<]+<\/span><\/button>/);
    const start = buttons(form).get("Clean up this copy")!;
    expect(start.props.disabled).toBe(false);
    start.props.onClick();
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("isn't started on an estimate for other words than those written, nor on a copy too long", () => {
    const stale = ask({ instructions: "only the page furniture", asked: "" });
    expect(buttons(stale).get("Clean up this copy")!.props.disabled).toBe(true);
    expect(renderToStaticMarkup(stale)).not.toContain("ask-cost");
    const named = renderToStaticMarkup(ask({ instructions: "the tables in section 2", asked: "the tables in section 2", offer: { ...OFFER, calls: 1, scope: "section 2, “Results”" } }));
    expect(named).toContain("Goes through section 2, “Results” section by section, in 1 part, one call.");
    const tooLong = ask({ offer: { ...OFFER, estimate: null, calls: 320, tooLong: true } });
    expect(renderToStaticMarkup(tooLong)).toContain("Too long to clean up at once (320 parts); name a section");
    expect(buttons(tooLong).get("Clean up this copy")!.props.disabled).toBe(true);
    const noModel = ask({ offer: null });
    expect(renderToStaticMarkup(noModel)).toContain("Connect a model in Settings to clean up.");
    expect(buttons(noModel).get("Clean up this copy")!.props.disabled).toBe(true);
    expect(scopeLine(OFFER)).toContain("nothing changes until you say so");
  });

  it("says so when the estimate can't be had", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ message: "The gateway isn't answering." }, { status: 500 }));
    expect(await priceCleanUp(7, "the tables")).toEqual({ error: "The estimate couldn't be worked out: The gateway isn't answering." });
    vi.stubGlobal("fetch", async () => Response.json({ offer: OFFER }));
    expect(await priceCleanUp(7, "the tables")).toEqual({ asked: "the tables", offer: OFFER });
  });

  it("asks the gateway for the estimate, the start and Cancel", async () => {
    const sent: { path: string; method: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      sent.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json({ offer: null, cleanUp: { state: "running", done: 0, total: 2, instructions: null } });
    });
    await getCleanUpOffer(7, "the tables & the heads");
    await startCleanUp(7, "  ");
    await startCleanUp(7, " the tables ");
    await stopCleanUp(7);
    expect(sent).toEqual([
      { path: "/api/library/7/changes/clean-up/estimate?instructions=the%20tables%20%26%20the%20heads", method: "GET", body: null },
      { path: "/api/library/7/changes/clean-up", method: "POST", body: {} },
      { path: "/api/library/7/changes/clean-up", method: "POST", body: { instructions: "the tables" } },
      { path: "/api/library/7/changes/clean-up", method: "DELETE", body: {} },
    ]);
  });
});

describe("the old copy's changes, offered to a new copy", () => {
  const REPLAY: ReplayOffer = {
    version: "v2",
    fit: 2,
    changes: 2,
    fitChanges: 1,
    outcomes: [
      { line: "Takes out page furniture: “Journal of Sleep 12”", refused: null },
      { line: "Joins “exam- ple”", refused: "Its text isn't in the new copy as it was, or can't be told apart there." },
      { line: "Takes out 1 paragraph", refused: null },
    ],
  };

  it("says which fit and which don't and why, with no model call, and makes them only on Make it", () => {
    const onMake = vi.fn();
    const onLeave = vi.fn();
    const view = ReplayOfferView({ replay: REPLAY, busy: false, onMake, onLeave });
    const html = renderToStaticMarkup(view);
    // Changes counted as the old copy had them, not their edits.
    expect(html).toContain("Your old copy had 2 changes");
    expect(html).toContain("Make the 1 change again that still fit this copy? No model call.");
    expect(html).toContain("Edits that fit:");
    expect(html).toContain("<li>Takes out page furniture: “Journal of Sleep 12”</li>");
    expect(html).toContain("Joins “exam- ple”: Its text isn&#x27;t in the new copy");
    expect(onMake).not.toHaveBeenCalled();
    buttons(view).get("Make it")!.props.onClick();
    expect(onMake).toHaveBeenCalledTimes(1);
    buttons(view).get("Leave them")!.props.onClick();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("offers only Close when none fit", () => {
    const none = { ...REPLAY, fit: 0, fitChanges: 0, outcomes: REPLAY.outcomes.map((o) => ({ ...o, refused: "No." })) };
    const view = ReplayOfferView({ replay: none, busy: false, onMake: () => {}, onLeave: () => {} });
    expect(renderToStaticMarkup(view)).toContain("None of them fit this copy. No model call.");
    expect([...buttons(view).keys()]).toEqual(["Close"]);
  });

  it("makes them against the copy it names, or leaves them", async () => {
    const sent: { path: string; method: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      sent.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json({});
    });
    await replayCopyChanges(7, "v2");
    await leaveCopyChanges(7);
    expect(sent).toEqual([
      { path: "/api/library/7/changes/replay", method: "POST", body: { version: "v2" } },
      { path: "/api/library/7/changes/replay", method: "DELETE", body: {} },
    ]);
  });
});

describe("the author's own text in a proposal", () => {
  it("is listed first, under its own heading, before Make it", () => {
    const html = renderToStaticMarkup(
      <FixProposalView proposal={{ ...PROPOSAL, outcomes: [{ line: "Takes out a sentence: It also helps mood.", refused: null }], authorText: ["It also helps mood."] }} busy={false} onMake={() => {}} onClose={() => {}} />,
    );
    expect(html).toMatch(/Takes out the author&#x27;s own text:<\/strong><ul><li>It also helps mood\.<\/li><\/ul>.*A change for your copy.*Make it/s);
    expect(renderToStaticMarkup(<FixProposalView proposal={{ ...PROPOSAL, authorText: [] }} busy={false} onMake={() => {}} onClose={() => {}} />)).not.toContain("author&#x27;s own text");
  });
});
