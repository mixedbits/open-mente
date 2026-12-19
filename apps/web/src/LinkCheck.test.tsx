import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinkQuestion, linkToShow } from "./LinkCheck.tsx";

// The question asked before a link that isn't the app's own is opened (PI7).

describe("where a link goes, shown before it is opened", () => {
  it("shows the host whole, and the rest of a long address cut in the middle until asked for all of it", () => {
    const secret = "my private words ".repeat(20);
    const href = `https://evil.example/collect?q=${encodeURIComponent(secret)}&end=1`;
    const short = linkToShow(href, false);
    expect(short.host).toBe("evil.example");
    expect(short.isCut).toBe(true);
    expect(short.rest).toContain(" … ");
    expect(short.rest.endsWith("&end=1")).toBe(true);
    const whole = linkToShow(href, true);
    expect(whole.rest).toBe(`/collect?q=${encodeURIComponent(secret)}&end=1`);
  });

  it("shows a short address as it is", () => {
    expect(linkToShow("https://a.example/", false)).toEqual({ host: "a.example", rest: "", isCut: false });
    expect(linkToShow("https://a.example/page?x=1", false)).toEqual({ host: "a.example", rest: "/page?x=1", isCut: false });
    // A host made to look like another is shown as it really is.
    expect(linkToShow("https://аpple.com/", false).host).toBe("xn--pple-43d.com");
  });

  it("asks with Open and Cancel, Cancel first, and offers the whole address when it is cut", () => {
    const html = renderToStaticMarkup(<LinkQuestion href={`https://evil.example/${"x".repeat(200)}`} onClose={() => {}} />);
    expect(html).toContain("<dialog");
    expect(html).toContain("<strong>evil.example</strong>");
    expect(html).toContain("Show the whole address");
    expect(html.indexOf(">Cancel<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Cancel<")).toBeLessThan(html.indexOf(">Open<"));
    expect(renderToStaticMarkup(<LinkQuestion href="https://a.example/b" onClose={() => {}} />)).not.toContain("Show the whole address");
  });
});
