import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "./api.ts";
import { leaveCopyChanges, replayCopyChanges, type ChangeOffer, type FixProposal, type ReplayOffer } from "./api.ts";
import { FixProposalView } from "./FixText.tsx";
import { isGeneralCleanUp as gatewayIsGeneralCleanUp } from "../../../packages/gateway/src/space/clean-up.ts";
import { CLEAN_UP_THIS_COPY, CleanUpShortcut, isGeneralCleanUp, ReplayOfferView } from "./CleanUp.tsx";

// Clean up this copy as a shortcut to the tutor (RT5), and the old copy's changes offered to a new copy (RT4).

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
afterEach(() => vi.unstubAllGlobals());

describe("Clean up this copy, in the copy's line (RT5)", () => {
  it("is a shortcut with its estimate that asks the tutor, and nothing else", () => {
    const onAsk = vi.fn();
    const line = CleanUpShortcut({ offer: OFFER, onAsk });
    const html = renderToStaticMarkup(line);
    expect(html).toMatch(/Clean up this copy<\/button> <span class="ask-cost" title="[^"]+">≈[^<]+<\/span>/);
    expect(html).toContain("Asks the tutor to clean up how this copy was read");
    // No status of its own: no parts, no Cancel.
    expect(html).not.toMatch(/parts|Cancel|Cleaning up/);
    expect([...buttons(line).keys()]).toEqual(["Clean up this copy"]);
    buttons(line).get("Clean up this copy")!.props.onClick();
    expect(onAsk).toHaveBeenCalledTimes(1);
    // It says that a proposal open in the conversation is replaced.
    expect(html).toContain("in place of a proposal open there");
  });

  it("says when the estimate can't be had, or that the copy is too long for one go", () => {
    const none = renderToStaticMarkup(<CleanUpShortcut offer={{ ...OFFER, estimate: null }} onAsk={() => {}} />);
    expect(none).not.toContain("ask-cost");
    expect(none).toContain("the estimate couldn&#x27;t be worked out");
    expect(renderToStaticMarkup(<CleanUpShortcut offer={null} onAsk={() => {}} />)).toContain("the estimate couldn&#x27;t be worked out");
    const tooLong = renderToStaticMarkup(<CleanUpShortcut offer={{ ...OFFER, estimate: null, tooLong: true }} onAsk={() => {}} />);
    expect(tooLong).not.toContain("ask-cost");
    expect(tooLong).toContain("too long at once: name a section in the tutor");
  });

  it("is a clean-up asked in general, by the same rule as the gateway's", () => {
    const general = ["Clean up this copy", "tidy this up", "Tidy up.", "please clean the text", "clean section 2", "clean up sections 2 and 3", "could you clean up the whole document", "cleanup", "clean part 1 and 2"];
    const named = ["clean page 3", "clean up 3", "clean 2", "clean up the tables in section 2", "clean this mess", "The text says the data should be clean.", "Is this text clean?", "drop the sidebar", "remove the Persian", "", "clean section 2000"];
    for (const asked of general) expect(isGeneralCleanUp(asked), asked).toBe(true);
    for (const asked of named) expect(isGeneralCleanUp(asked), asked).toBe(false);
    // The gateway sends these with the fixed clean-up words: the two copies of the rule can't drift apart.
    for (const asked of [...general, ...named]) expect(gatewayIsGeneralCleanUp(asked), asked).toBe(isGeneralCleanUp(asked));
  });

  it("sends the words the tutor reads as a clean-up", () => {
    expect(CLEAN_UP_THIS_COPY).toBe("Clean up this copy");
  });

  it("has no clean-up of its own left to start, follow or cancel on the gateway", () => {
    for (const gone of ["getCleanUpOffer", "startCleanUp", "getCleanUp", "stopCleanUp"]) expect(Object.keys(api)).not.toContain(gone);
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
