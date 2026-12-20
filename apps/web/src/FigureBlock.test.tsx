import { renderFigure } from "figurefactory";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpaceMessage } from "./api.ts";
import { noteDoc, textToDoc } from "./api/notes.ts";
import { FigureBlock, ReplyFigure } from "./FigureBlock.tsx";
import { FIGURE_CHARS, FIGURE_FAILED, figureBlocks, figureId, figureStill } from "./figureBlock.ts";
import FigureView, { stepLabel, StillFigure, widthFor } from "./FigureView.tsx";
import { MathText } from "./MathText.tsx";
import { drawnEntry, SketchbookList } from "./Sketchbook.tsx";
import { GivenSketches } from "./SketchFigure.tsx";
import { keptText } from "./SpaceTutor.tsx";
import { replyWithSketch, type TutorMessage } from "./TutorDrawer.tsx";

// FE4: figure blocks drawn by FigureFactory wherever sketches are drawn.

afterEach(() => vi.unstubAllGlobals());

const FLOW = { version: 1, type: "flow", title: "Password reset", nodes: [{ id: "start", label: "Reset requested", kind: "start" }, { id: "stop", label: "Stop", kind: "end" }], edges: [{ from: "start", to: "stop" }] };
const STEPPED = { type: "architecture", title: "A request", nodes: [{ id: "web", label: "Web" }, { id: "api", label: "API" }], edges: [{ from: "web", to: "api" }], steps: [{ caption: "The page asks", show: ["web"] }, { caption: "The API answers", show: ["api", "web>api"] }] };
const SOLID = { type: "solid", title: "A cylinder", solids: [{ id: "c", cylinder: [2, 5], material: "blue" }] };
const spec = (value: unknown) => JSON.stringify(value);
const fenced = (value: unknown) => "```figure\n" + (typeof value === "string" ? value : spec(value)) + "\n```";
const SKETCH = 'title: The sun\nsun = circle "Sun" fill yellow';

/** The element names and attribute names in some markup; fails when a "<" isn't the start of a well-formed tag. */
function tagsIn(markup: string): { elements: string[]; attributes: string[] } {
  const tags = [...markup.matchAll(/<\/?([a-zA-Z][\w:-]*)((?:\s+[\w:-]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*\/?>/g)];
  expect(tags.length).toBe((markup.match(/</g) ?? []).length);
  const attributes = tags.flatMap((t) => [...(t[2] ?? "").matchAll(/\s+([\w:-]+)(?:=(?:"[^"]*"|'[^']*'))?/g)].map((a) => a[1]!));
  return { elements: tags.map((t) => t[1]!.toLowerCase()), attributes };
}

describe("a figure block in the text (FE4)", () => {
  it("is drawn in place of its spec, beside an old sketch, which still draws as before", () => {
    const html = renderToStaticMarkup(<MathText text={`Look:\n\n${fenced(FLOW)}\n\n\`\`\`sketch\n${SKETCH}\n\`\`\`\n\nDone.`} />);
    // The engine is loaded with the first figure: until then, room for it and nothing of the spec.
    expect(html).toContain('<div class="figure-loading" aria-hidden="true"></div>');
    expect(html).not.toContain("Reset requested");
    expect(html).not.toContain("&quot;type&quot;");
    expect(html).toContain('<figure class="sketch">');
    expect(html).toContain("<p>Done.</p>");
  });

  it("isn't cut by a ``` inside its JSON: the text after it is read as text", () => {
    const withFence = { ...FLOW, title: "Fences ``` in a title" };
    const html = renderToStaticMarkup(<MathText text={`Before.\n\n${fenced(withFence)}\n\nAfter.`} />);
    expect(html).toContain("<p>Before.</p>");
    expect(html).toContain("<p>After.</p>");
    expect(html).not.toContain("in a title");
    expect(figureBlocks(`${fenced(withFence)}\n\nAfter.`)).toEqual([spec(withFence)]);
  });

  it("shows the quiet note, with the reason as text, for one over the limit", () => {
    const big = spec({ ...FLOW, title: "x".repeat(FIGURE_CHARS) });
    const html = renderToStaticMarkup(<FigureBlock block={big} />);
    expect(html).toContain(`<p class="figure-failed muted">${FIGURE_FAILED.replace("'", "&#x27;")}`);
    expect(html).toContain("over 20,000");
    expect(html).not.toContain("xxxxxxxx");
  });
});

describe("a figure drawn and played (FE4)", () => {
  it("has Expand, and an empty place the player mounts the engine's result in", () => {
    const html = renderToStaticMarkup(<FigureView block={spec(FLOW)} />);
    expect(html).toContain('<figure class="figure-block"><div class="figure-picture"></div>');
    expect(html).toMatch(/<button type="button" class="sketch-expand" aria-haspopup="dialog">.*Expand<\/button>/);
    expect(html).not.toContain(">Back</button>");
  });

  it("has Back, Next and Replay for its steps, the app's own, and its last step's caption until it plays", () => {
    const html = renderToStaticMarkup(<FigureView block={spec(STEPPED)} />);
    expect(html).toContain('<button type="button">Back</button>');
    expect(html).toContain('<button type="button" disabled="">Next</button>');
    expect(html).toContain(">Replay</button>");
    expect(html).toContain("Step 2 of 2");
    expect(html).toContain('<figcaption aria-live="polite">The API answers</figcaption>');
    expect(stepLabel(0, 3)).toBe("Start · 3 steps");
  });

  it("under reduced motion has no Replay", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
    const html = renderToStaticMarkup(<FigureView block={spec(STEPPED)} />);
    expect(html).toContain(">Next</button>");
    expect(html).not.toContain(">Replay</button>");
  });

  it("says a 3D one can be turned by dragging", () => {
    expect(renderToStaticMarkup(<FigureView block={spec(SOLID)} />)).toContain("Drag the picture to turn it.");
  });

  it("is drawn in the dark theme when the computer is dark", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("dark"), addEventListener() {}, removeEventListener() {} }));
    const light = figureStill(renderFigure, spec(FLOW), { theme: "light" });
    const dark = figureStill(renderFigure, spec(FLOW), { theme: "dark" });
    expect(light.ok && dark.ok && light.svg !== dark.svg).toBe(true);
    const html = renderToStaticMarkup(<StillFigure block={spec(FLOW)} />);
    expect(html).toContain(encodeURIComponent((dark.ok && dark.svg.slice(0, 200)) || "").slice(0, 60));
  });

  it("a block that is SVG text, not a spec, isn't drawn: the engine's first error is shown as text", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>';
    const html = renderToStaticMarkup(<FigureView block={svg} />);
    expect(html).toContain('<p class="figure-failed muted">');
    expect(html).toContain("not valid JSON");
    expect(html).not.toMatch(/<svg|<script|\sonload=/i);
    expect(html).toContain("&lt;svg");
  });

  it("markup in a label stays text: the engine escapes it, and its error quoting it is text too", () => {
    const hostile = { type: "flow", title: '<img src=x onerror="alert(1)">', nodes: [{ id: "a", label: "<script>alert(1)</script>" }, { id: "b", label: "</text><foreignObject>x</foreignObject>" }], edges: [{ from: "a", to: "b" }] };
    const still = figureStill(renderFigure, spec(hostile), { theme: "light" });
    expect(still.ok).toBe(true);
    if (still.ok) {
      const { elements, attributes } = tagsIn(still.svg);
      expect(elements.filter((e) => ["script", "img", "foreignobject", "a"].includes(e))).toEqual([]);
      expect(attributes.filter((a) => /^on/i.test(a) || a === "href")).toEqual([]);
      expect(still.alt).toBe('<img src=x onerror="alert(1)">');
    }
    // As an image, its name in alt (escaped by React), nothing of it markup.
    const html = renderToStaticMarkup(<StillFigure block={spec(hostile)} />);
    expect(html).toMatch(/^<img class="drawing figure-still" src="data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(html).not.toMatch(/<script|<foreignObject/i);
    const refused = renderToStaticMarkup(<FigureView block={'{"type": "flow", "nodes": [{"id": "<b>x</b>"'} />);
    expect(refused).not.toContain("<b>");
  });

  it("gets an id of its own for the engine from React's, as the engine's ids are written", () => {
    expect(figureId(":r1a:")).toBe("fig-r1a");
    expect(figureId("«r2»")).toBe("fig-r2");
    expect(widthFor(0)).toBe(860);
    expect(widthFor(200)).toBe(320);
    expect(widthFor(640.7)).toBe(640);
  });
});

describe("a figure on the phone (FE4)", () => {
  it("is the still the computer sent, as an image", () => {
    const given = new Map([[spec(FLOW), { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', width: 10, height: 10, alt: "Password reset" }]]);
    const html = renderToStaticMarkup(
      <GivenSketches.Provider value={given}>
        <MathText text={fenced(FLOW)} />
      </GivenSketches.Provider>,
    );
    expect(html).toContain('<img class="drawing figure-still" src="data:image/svg+xml;charset=utf-8,');
    expect(html).toContain('alt="Password reset"');
  });
});

describe("a research tutor's reply with a figure (FE4)", () => {
  const reply = { id: 1, role: "tutor", text: "Here.", sentences: [{ text: "Here.", quote: null }], figure: spec(FLOW) } as unknown as SpaceMessage;

  it("shows it under the reply, and nothing when there is none", () => {
    // (The engine loads with the first figure: before then, its place; after, the figure.)
    expect(renderToStaticMarkup(<ReplyFigure figure={spec(FLOW)} />)).toMatch(/class="figure-(loading|block)"/);
    expect(renderToStaticMarkup(<ReplyFigure figure={null} />)).toBe("");
  });

  it("keeps it in a note as its block, drawn there as a light still", async () => {
    expect(keptText(reply)).toBe(`Here.\n\n${fenced(FLOW)}`);
    const doc = (await noteDoc(keptText(reply))) as { content: { type: string; attrs?: { src: string; alt: string } }[] };
    const image = doc.content.find((n) => n.type === "image")!;
    expect(image.attrs!.src).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(image.attrs!.alt).toBe("Password reset");
    const light = figureStill(renderFigure, spec(FLOW), { theme: "light" });
    expect(light.ok && decodeURIComponent(image.attrs!.src).includes(light.svg.slice(0, 120))).toBe(true);
  });

  it("keeps one the engine refuses as written, and a sketch as before", () => {
    const doc = textToDoc(`${fenced("<svg/>")}\n\n\`\`\`sketch\n${SKETCH}\n\`\`\``, renderFigure) as { content: { type: string }[] };
    expect(doc.content.map((n) => n.type)).toEqual(["codeBlock", "image"]);
  });
});

describe("figures in the Sketchbook (FE4)", () => {
  const entry = (block: string, format: "sketch" | "figure", name: string) => ({ id: name.length, block, format, name, at: "2026-12-10T10:00:00Z", from: { kind: "goal" as const, messageId: 1 }, linked: true });

  it("draws a figure's card as an image of its still, beside a sketch's", () => {
    const list = [drawnEntry(entry(spec(FLOW), "figure", "Password reset"), renderFigure), drawnEntry(entry(SKETCH, "sketch", "The sun"), renderFigure)];
    const html = renderToStaticMarkup(<SketchbookList sketches={list} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} />);
    expect(html).toMatch(/<span class="sketchbook-thumb figure-thumb" aria-hidden="true"><img src="data:image\/svg\+xml;charset=utf-8,%3Csvg[^"]*" alt=""\/><\/span>/);
    expect(html).toContain('<span class="sketchbook-thumb" aria-hidden="true"><svg ');
    expect(html).toContain('<span class="note-name">Password reset</span>');
  });

  it("before the engine is loaded, and for one it refuses, the card has no picture", () => {
    expect(drawnEntry(entry(spec(FLOW), "figure", "x")).image).toBeNull();
    expect(drawnEntry(entry("<svg/>", "figure", "x"), renderFigure).image).toBeNull();
  });

  it("goes back to the reply a figure was drawn in, holding it whole", () => {
    const messages: TutorMessage[] = [
      { id: 1, role: "user", text: "draw it", ts: "t1" },
      { id: 2, role: "assistant", text: `Here.\n\n${fenced(FLOW)}`, ts: "t1" },
    ];
    expect(replyWithSketch(messages, { messageId: 99, block: spec(FLOW), at: "t1" })).toBe(1);
  });
});
