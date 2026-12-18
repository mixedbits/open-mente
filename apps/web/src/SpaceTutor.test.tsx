import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cachedText, CopyReads } from "./SpaceTutor.tsx";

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

  it("says nothing of the cache when the copy isn't in it", () => {
    expect(cachedText(null)).toBeNull();
    expect(cachedText({ tokens: 900, until: "2026-12-17T12:05:00.000Z" })).toBe("Copy cached: about 900 tokens at the cached price");
  });
});
