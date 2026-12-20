import { describe, expect, it } from "vitest";
import { drawFigure, FIGURE_CHARS, figureBlocks, figureIn, figureName, withoutFigureBlocks } from "./figure.ts";

// FE4: figure blocks, drawn by FigureFactory.

const FLOW = { version: 1, type: "flow", title: "Password reset", nodes: [{ id: "start", label: "Reset requested", kind: "start" }, { id: "stop", label: "Stop", kind: "end" }], edges: [{ from: "start", to: "stop" }] };
const STEPPED = { type: "architecture", title: "A request", nodes: [{ id: "web", label: "Web" }, { id: "api", label: "API" }], edges: [{ from: "web", to: "api" }], steps: [{ caption: "The page asks", show: ["web"] }, { caption: "The API answers", show: ["api", "web>api"] }] };
const fenced = (spec: unknown) => "```figure\n" + (typeof spec === "string" ? spec : JSON.stringify(spec)) + "\n```";

describe("figure blocks in a text (FE4)", () => {
  it("finds each block's spec", () => {
    const text = `Look:\n\n${fenced(FLOW)}\n\nand\n\n${fenced(STEPPED)}\n\nDone.`;
    expect(figureBlocks(text).map((b) => JSON.parse(b).title)).toEqual(["Password reset", "A request"]);
  });

  it("isn't cut by a ``` inside one of its JSON strings: it ends at a fence on a line of its own", () => {
    const spec = { ...FLOW, title: "Code ``` fences" };
    const [block] = figureBlocks(`${fenced(spec)}\n\nAfter.`);
    expect(JSON.parse(block!).title).toBe("Code ``` fences");
    expect(figureIn(block!)?.alt).toBe("Code ``` fences");
  });

  it("ends at the first ``` when its closing fence isn't on a line of its own, without swallowing the next block", () => {
    const text = '```figure\n{"type":"flow","nodes":[{"id":"a","label":"A"}]}```\nmiddle\n```sketch\nx = rect "X"\n```';
    expect(figureBlocks(text)).toEqual(['{"type":"flow","nodes":[{"id":"a","label":"A"}]}']);
    expect(withoutFigureBlocks(text)).toBe('\nmiddle\n```sketch\nx = rect "X"\n```');
  });

  it("takes one left open (a reply cut off) out of the words", () => {
    expect(withoutFigureBlocks('Here.\n```figure\n{"type":"flow"')).toBe("Here.\n");
  });
});

describe("a figure's still (FE4)", () => {
  it("is the engine's SVG, light, named by its title", () => {
    const drawn = figureIn(JSON.stringify(FLOW))!;
    expect(drawn.svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(drawn.alt).toBe("Password reset");
    expect(drawn.width).toBeGreaterThan(0);
    expect(figureName(JSON.stringify(FLOW))).toBe("Password reset");
    // With no title, what the engine calls it.
    expect(figureName(JSON.stringify({ type: "flow", nodes: [{ id: "a", label: "A" }] }))).toBe("Flow diagram");
  });

  it("for paper has no filter (a PDF converter drops them)", () => {
    const spec = JSON.stringify(FLOW);
    expect(figureIn(spec)?.svg).toContain("<filter");
    expect(figureIn(spec, { print: true })?.svg).not.toContain("<filter");
  });

  it("is refused for what isn't a spec: SVG as text, markup, an empty block", () => {
    expect(figureIn('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>')).toBeNull();
    expect(figureIn("<img src=x onerror=alert(1)>")).toBeNull();
    expect(figureIn("")).toBeNull();
    const refused = drawFigure("<svg/>");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/not valid JSON/);
  });

  it("escapes markup in its labels and title: nothing of the spec becomes markup", () => {
    const hostile = { type: "flow", title: '<script>alert("t")</script>', nodes: [{ id: "a", label: '<img src=x onerror="alert(1)">' }, { id: "b", label: "</text><script>x</script>" }], edges: [{ from: "a", to: "b", label: "&amp; <b>" }] };
    const drawn = figureIn(JSON.stringify(hostile))!;
    expect(drawn.svg).not.toMatch(/<script|<img|<b>|\son\w+=/i);
    expect(drawn.svg).toContain("&lt;img");
    expect(drawn.alt).toBe('<script>alert("t")</script>');
  });

  it("isn't parsed over the limit, with the reason", () => {
    const big = JSON.stringify({ ...FLOW, title: "x".repeat(FIGURE_CHARS) });
    expect(figureIn(big)).toBeNull();
    const refused = drawFigure(big);
    expect(refused.ok === false && refused.error).toContain(`over ${FIGURE_CHARS}`);
  });

  it("is a stepped figure's last step, with no script in it", () => {
    const drawn = figureIn(JSON.stringify(STEPPED))!;
    expect(drawn.svg).toContain("API");
    expect(drawn.svg).not.toContain("<script");
  });
});
