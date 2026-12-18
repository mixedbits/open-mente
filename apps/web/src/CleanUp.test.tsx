import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "./api.ts";
import { leaveCopyChanges, replayCopyChanges, type ReplayOffer } from "./api.ts";
import { ReplayOfferView } from "./CleanUp.tsx";

// The old copy's changes offered to a new copy (RT4); a clean-up is asked of the tutor (RT6).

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

afterEach(() => vi.unstubAllGlobals());

describe("changes asked only of the tutor (RT6)", () => {
  it("leaves no other way to change the copy: no Fix the text, request, Make it or Undo all", () => {
    for (const gone of ["proposeFix", "makeCopyChange", "requestCopyChange", "undoAllCopyChanges", "getCleanUpOffer", "startCleanUp"]) expect(Object.keys(api)).not.toContain(gone);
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
