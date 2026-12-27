import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BlockText, styledRun } from "./BlockText.tsx";

describe("a styled block (MD1)", () => {
  it("shows headings by their level, items by their number and depth", () => {
    expect(renderToStaticMarkup(<BlockText block={{ type: "heading", level: 2, text: "A" }}>A</BlockText>)).toBe("<h3>A</h3>");
    expect(renderToStaticMarkup(<BlockText block={{ type: "heading", text: "A" }}>A</BlockText>)).toBe("<h2>A</h2>");
    expect(renderToStaticMarkup(<BlockText block={{ type: "item", number: 3, depth: 1, text: "A" }}>A</BlockText>)).toContain('style="--depth:1" data-number="3"');
  });

  it("styles the part of a text asked for, whatever starts inside it", () => {
    const text = "Sleep helps memory";
    const styles = [{ from: 0, to: 11, as: "bold" as const }, { from: 6, to: 18, as: "link" as const, href: "https://a.b" }];
    expect(renderToStaticMarkup(<>{styledRun(text, styles, 3, 18)}</>)).toBe(
      '<strong>ep </strong><a href="https://a.b" target="_blank" rel="noreferrer noopener"><strong>helps</strong></a><a href="https://a.b" target="_blank" rel="noreferrer noopener"> memory</a>',
    );
  });
});
