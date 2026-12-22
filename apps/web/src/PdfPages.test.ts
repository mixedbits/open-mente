import { describe, expect, it } from "vitest";
import { firstPageOf, pageOf, pageOfBookmark } from "./PdfPages.tsx";

describe("a course PDF's pages (GU1a)", () => {
  it("opens at the first page a row names", () => {
    expect(firstPageOf("pages 12–30")).toBe(12);
    expect(firstPageOf("page 7")).toBe(7);
    expect(firstPageOf("pp. 4–9")).toBe(4);
    expect(firstPageOf("Chapter 3")).toBeNull();
    expect(firstPageOf(null)).toBeNull();
  });
  it("finds a repeated or short bookmarked phrase using its context", () => {
    expect(pageOfBookmark(["Earlier example. The answer. Next.", "Second example. The answer. Last."], {
      words: "The answer", before: "secondexample", after: "last", page: null, block: 1, fraction: 0,
    })).toBe(2);
  });
  it("finds a quote's page whatever its spacing, case and hyphens", () => {
    const pages = ["Propositions. A proposition is true or false.", "Truth tables. A truth table lists the value of a com-\npound proposition for every assignment."];
    expect(pageOf(pages, "the value of a compound proposition")).toBe(2);
    expect(pageOf(pages, "A PROPOSITION is true or false")).toBe(1);
    expect(pageOf(pages, "nowhere in this document at all")).toBeNull();
    // Too short to tell one page from another.
    expect(pageOf(pages, "A truth")).toBeNull();
  });
});

describe("a page sent to the tutor as a picture (GU3b)", () => {
  it("goes with every question about a scan, and with one about what a page shows", async () => {
    const { sendsPicture } = await import("./PdfPages.tsx");
    expect(sendsPicture("what does it say?", true)).toBe(true);
    expect(sendsPicture("What does Figure 2 show?", false)).toBe(true);
    expect(sendsPicture("Explain the table on this page", false)).toBe(true);
    expect(sendsPicture("Why is the base case needed?", false)).toBe(false);
    expect(sendsPicture("Is this configurable?", false)).toBe(false);
    expect(sendsPicture("Where is it in the table of contents?", false)).toBe(false);
    expect(sendsPicture("What's the big picture here?", false)).toBe(false);
  });
});
