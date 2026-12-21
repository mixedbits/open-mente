import { describe, expect, it } from "vitest";
import { firstPageOf, pageOf } from "./PdfPages.tsx";

describe("a course PDF's pages (GU1a)", () => {
  it("opens at the first page a row names", () => {
    expect(firstPageOf("pages 12–30")).toBe(12);
    expect(firstPageOf("page 7")).toBe(7);
    expect(firstPageOf("pp. 4–9")).toBe(4);
    expect(firstPageOf("Chapter 3")).toBeNull();
    expect(firstPageOf(null)).toBeNull();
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
