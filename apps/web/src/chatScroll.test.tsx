import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fromEnd, ToLatest } from "./chatScroll.tsx";

describe("a tutor's conversation keeps to its latest message", () => {
  it("measures how far it is scrolled up from its end", () => {
    expect(fromEnd({ scrollHeight: 2000, scrollTop: 1600, clientHeight: 400 })).toBe(0);
    expect(fromEnd({ scrollHeight: 2000, scrollTop: 600, clientHeight: 400 })).toBe(1000);
  });

  it("shows the arrow back only while scrolled up", () => {
    expect(renderToStaticMarkup(<ToLatest away={false} onClick={() => {}} />)).toBe("");
    const html = renderToStaticMarkup(<ToLatest away onClick={() => {}} />);
    expect(html).toContain('class="to-latest"');
    expect(html).toContain('aria-label="Go to the latest message"');
  });
});
