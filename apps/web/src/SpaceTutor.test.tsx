import { upTo } from "./CostEstimate.tsx";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChangeOffer } from "./api.ts";
import { cachedText, CopyReads, offerRead, offerWhileTyping } from "./SpaceTutor.tsx";

// What the research tutor reads of the document open, said in its panel (RT1).

describe("the line on what the tutor reads", () => {
  it("says the whole copy is read, and while it is cached, how much is read at the cached price", () => {
    expect(renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null }} />)).toContain(">Reads the whole copy</p>");
    const cached = renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: { tokens: 12_345, until: "2026-12-17T12:05:00.000Z" } }} />);
    expect(cached).toContain("Reads the whole copy · Copy cached: about 12,345 tokens at the cached price");
    expect(cached).toContain("sends this copy whole, with its map");
  });

  it("says when only the parts asked about are read, and why", () => {
    const html = renderToStaticMarkup(<CopyReads ask={{ reads: "parts", cached: null }} />);
    expect(html).toContain(">Reads the parts you ask about</p>");
    expect(html).toContain("too long to send whole");
  });

  it("offers to read a long document whole, or in parts again, and no choice where there is none", () => {
    const parts = renderToStaticMarkup(<CopyReads ask={{ reads: "parts", cached: null, choice: { tokens: 74_000, others: false } }} onChoose={() => {}} />);
    expect(parts).toContain(">Read the whole document</button>");
    expect(parts).toContain("about 74,000 tokens");
    expect(parts).not.toContain("too long");
    expect(renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null, choice: { tokens: 74_000, others: false } }} onChoose={() => {}} />)).toContain(">Read only the parts</button>");
    expect(renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null, choice: null }} onChoose={() => {}} />)).not.toContain("<button");
  });

  it("offers to read the space's other documents too, when a short one goes without them", () => {
    const html = renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null, choice: { tokens: 21_000, others: true }, leftOut: 1 }} onChoose={() => {}} />);
    expect(html).toContain(">Read the others too</button>");
    expect(html).toContain("about 21,000 tokens");
    // Sent now: back to this one alone, which still goes whole. A scan has the choice too.
    expect(renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null, choice: { tokens: 21_000, others: true }, leftOut: 0 }} onChoose={() => {}} />)).toContain(">Read only this document</button>");
    const scan = renderToStaticMarkup(<CopyReads ask={{ reads: "whole", cached: null, choice: { tokens: 21_000, others: true }, leftOut: 1 }} scan onChoose={() => {}} />);
    expect(scan).toContain("Sees the page on screen");
    expect(scan).toContain(">Read the others too</button>");
  });

  it("says nothing of the cache when the copy isn't in it", () => {
    expect(cachedText(null)).toBeNull();
    expect(cachedText({ tokens: 900, until: "2026-12-17T12:05:00.000Z" })).toBe("Copy cached: about 900 tokens at the cached price");
  });
});

// The box a question is typed in stays put (TI1): the row offering a change didn't come and go with each key.
describe("the change offer while a question is typed", () => {
  const offer: ChangeOffer = { estimate: null, model: "anthropic/claude", calls: 1, scope: "the whole copy", copies: 1, tooLong: false };

  it("keeps the last offer read while the words still ask for a change, before the new ones are read", () => {
    // Read for "please remove paragraph"; the next keys are typed before it is read again.
    for (const typed of ["please remove paragraph ", "please remove paragraph 3", "please remove paragraph 3 from the text"]) {
      expect(offerWhileTyping(offer, typed), typed).toBe(offer);
    }
  });

  it("drops it once the words no longer ask for a change, and shows none before one is read", () => {
    expect(offerWhileTyping(offer, "Why did they remove paragraph 3?")).toBeNull();
    expect(offerWhileTyping(offer, "")).toBeNull();
    expect(offerWhileTyping(null, "please remove paragraph 3")).toBeNull();
  });
});

// A change or a clean-up is sent on the estimate read for the words written, never on one for earlier words.
describe("the change offer read for the words written", () => {
  const section = { estimate: null, model: "anthropic/model", calls: 1, scope: "section 2, “Methods”", copies: 1, tooLong: false } as ChangeOffer;

  it("isn't started on an estimate for other words than those written", () => {
    // "clean section 2" was priced, then edited to "clean up this copy": the section's price isn't the whole copy's.
    const last = { asked: "clean section 2", sourceId: 1, at: null, offer: section };
    expect(offerRead(last, "clean up this copy")).toEqual({ now: false, offer: null });
    expect(offerRead(null, "clean up this copy")).toEqual({ now: false, offer: null });
    // Read for these words: sent on it.
    expect(offerRead(last, "clean section 2")).toEqual({ now: true, offer: section });
    // Read, and none to be had: known, and said.
    expect(offerRead({ asked: "clean up this copy", sourceId: 1, at: null, offer: null }, "clean up this copy")).toEqual({ now: true, offer: null });
  });

  it("keeps the last row on screen meanwhile, so the box stays put", () => {
    expect(offerWhileTyping(section, "clean up this copy")).toBe(section);
  });
});

describe("the most a drawing costs (FX2)", () => {
  const estimate = { tokens: [83_000, 105_000] as [number, number], unpriced: [], free: [], calibrated: true, models: {} };
  it("is said in dollars, or in tokens without a price", () => {
    expect(upTo({ ...estimate, costUsd: [0.015, 0.23] })).toBe("up to $0.23");
    expect(upTo({ ...estimate, costUsd: null })).toBe("up to 105k tokens");
  });
});
