import { renderFigure } from "figurefactory";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpaceMessage } from "./api.ts";
import { noteDoc, textToDoc } from "./api/notes.ts";
import { FigureBlock, ReplyFigure } from "./FigureBlock.tsx";
import { FIGURE_CHARS, FIGURE_FAILED, figureBlocks, figureId, figureStill } from "./figureBlock.ts";
import FigureView, { expandName, stepLabel, widthFor } from "./FigureView.tsx";
import { useColorScheme } from "./useColorScheme.ts";
import { FIGURES_DRAWN, MathText } from "./MathText.tsx";
import { KeptStills } from "./phone/stills.ts";
import { drawnEntry, figureThumb, SketchbookList } from "./Sketchbook.tsx";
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

  it("is drawn in the dark theme when the computer is dark: its card is dark", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("dark"), addEventListener() {}, removeEventListener() {} }));
    function Scheme() {
      return <>{useColorScheme()}</>;
    }
    expect(renderToStaticMarkup(<Scheme />)).toBe("dark");
    // The card's fill: the first path the engine draws.
    const card = (theme: "light" | "dark") => {
      const still = figureStill(renderFigure, spec(FLOW), { theme });
      const fill = still.ok ? /<path d="M16\.5[^"]*" fill="#([0-9A-Fa-f]{6})"/.exec(still.svg)?.[1] : undefined;
      return parseInt(fill ?? "0", 16);
    };
    const brightness = (rgb: number) => ((rgb >> 16) & 255) + ((rgb >> 8) & 255) + (rgb & 255);
    expect(brightness(card("light"))).toBeGreaterThan(600);
    expect(brightness(card("dark"))).toBeLessThan(200);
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

    const refused = renderToStaticMarkup(<FigureView block={'{"type": "flow", "nodes": [{"id": "<b>x</b>"'} />);
    expect(refused).not.toContain("<b>");
  });

  it("names its expanded view by the spec's title before it is drawn, and by the drawing after", () => {
    expect(expandName(spec(FLOW), null)).toBe("Password reset");
    expect(expandName(spec({ type: "flow", nodes: [{ id: "a", label: "A" }] }), null)).toBe("A figure");
    expect(expandName("<svg/>", null)).toBe("A figure");
    expect(expandName(spec(FLOW), renderFigure(spec(FLOW)))).toBe("Password reset");
  });

  it("gets an id of its own for the engine from React's, as the engine's ids are written", () => {
    expect(figureId(":r1a:")).toBe("fig-r1a");
    expect(figureId("«r2»")).toBe("fig-r2");
    expect(widthFor(0)).toBe(860);
    // Laid out at 680 at the narrowest, and scaled down to a narrower room (D166).
    expect(widthFor(200)).toBe(680);
    expect(widthFor(640.7)).toBe(680);
    expect(widthFor(700.7)).toBe(700);
  });
});

describe("a figure on the phone (FE4)", () => {
  it("one the computer didn't send drawn says it is shown on the computer: the engine isn't loaded there", () => {
    const html = renderToStaticMarkup(
      <GivenSketches.Provider value={new Map()}>
        <MathText text={fenced(FLOW)} />
      </GivenSketches.Provider>,
    );
    expect(html).toContain("This figure is shown on the computer.");
    expect(html).not.toContain("figure-loading");
  });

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
  let nextId = 1000;
  const entry = (block: string, format: "sketch" | "figure", name: string) => ({ id: nextId++, block, format, name, at: "2026-12-10T10:00:00Z", from: { kind: "goal" as const, messageId: 1 }, linked: true });
  const counting = () => {
    const calls = { n: 0 };
    const render = ((...args: Parameters<typeof renderFigure>) => {
      calls.n++;
      return renderFigure(...args);
    }) as typeof renderFigure;
    return { calls, render };
  };

  it("draws a figure's card as an image of its still, once for each theme, beside a sketch's", () => {
    const { calls, render } = counting();
    const figure = entry(spec(FLOW), "figure", "Password reset");
    const thumb = figureThumb(render, figure, "light");
    expect(thumb && "image" in thumb && thumb.image).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(figureThumb(render, figure, "light")).toBe(thumb);
    figureThumb(render, figure, "dark");
    figureThumb(render, figure, "dark");
    expect(calls.n).toBe(2);
    const html = renderToStaticMarkup(<SketchbookList sketches={[drawnEntry(figure), drawnEntry(entry(SKETCH, "sketch", "The sun"))]} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} render={render} />);
    expect(html).toMatch(/<span class="sketchbook-thumb figure-thumb" aria-hidden="true"><img src="data:image\/svg\+xml;charset=utf-8,%3Csvg[^"]*" alt=""\/><\/span>/);
    expect(html).toContain('<span class="sketchbook-thumb" aria-hidden="true"><svg ');
    expect(html).toContain('<span class="note-name">Password reset</span>');
    expect(calls.n).toBe(2);
  });

  it("taking a card out draws none of the others again", () => {
    const { calls, render } = counting();
    const cards = [0, 1, 2].map((k) => entry(spec({ ...FLOW, title: `Flow ${k}` }), "figure", `Flow ${k}`));
    const list = (shown: typeof cards) => renderToStaticMarkup(<SketchbookList sketches={shown.map((c) => drawnEntry(c))} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} render={render} />);
    list(cards);
    expect(calls.n).toBe(3);
    list(cards.slice(1));
    expect(calls.n).toBe(3);
  });

  it("shows a still too large for a card as its name instead", () => {
    const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
    const forest = JSON.stringify({ type: "illustration", title: "Forest", parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i, material: "wood" })) });
    const card = entry(forest, "figure", "Forest");
    expect(figureThumb(renderFigure, card, "light")).toEqual({ large: true });
    const html = renderToStaticMarkup(<SketchbookList sketches={[drawnEntry(card)]} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} render={renderFigure} />);
    expect(html).toContain('<span class="sketchbook-thumb figure-thumb figure-thumb-large" aria-hidden="true">Forest</span>');
  });

  it("before the engine is loaded, the card has no picture yet; one the engine refuses says it couldn't be drawn", () => {
    const html = renderToStaticMarkup(<SketchbookList sketches={[drawnEntry(entry(spec(FLOW), "figure", "x"))]} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} />);
    expect(html).toContain('<span class="sketchbook-thumb figure-thumb" aria-hidden="true"></span>');
    const refused = entry("<svg/>", "figure", "x");
    expect(figureThumb(renderFigure, refused, "light")).toBeNull();
    const card = renderToStaticMarkup(<SketchbookList sketches={[drawnEntry(refused)]} older={0} onOpen={() => {}} onRemove={() => {}} linkTo={() => null} render={renderFigure} />);
    expect(card).toContain('<span class="sketchbook-thumb figure-thumb figure-thumb-large" aria-hidden="true">Couldn&#x27;t be drawn</span>');
  });

  it("goes back to the reply a figure was drawn in, holding it whole", () => {
    const messages: TutorMessage[] = [
      { id: 1, role: "user", text: "draw it", ts: "t1" },
      { id: 2, role: "assistant", text: `Here.\n\n${fenced(FLOW)}`, ts: "t1" },
    ];
    expect(replyWithSketch(messages, { messageId: 99, block: spec(FLOW), at: "t1" })).toBe(1);
  });
});

describe("the page finds the figures the gateway finds (FE4)", () => {
  const SPEC = JSON.stringify({ type: "flow", title: "A ``` in it", nodes: [{ id: "a", label: "A" }] });
  const PLAIN = JSON.stringify({ type: "flow", title: "Plain", nodes: [{ id: "a", label: "A" }] });
  const drawn = (text: string) => (renderToStaticMarkup(<MathText text={text} />).match(/class="figure-(loading|block|failed)/g) ?? []).length;
  const cases: [string, string, number][] = [
    ["upper case", "```FIGURE\n" + SPEC + "\n```\n\nAfter.", 1],
    ["mixed case", "```Figure\n" + SPEC + "\n```", 1],
    ["CRLF", "Before.\r\n\r\n```figure\r\n" + SPEC + "\r\n```\r\n\r\nAfter.", 1],
    ["inside a code block", "```text\nexample:\n```figure\n" + PLAIN + "\n", 0],
    ["inside display math", "$$ x ```figure\n" + PLAIN + "\n``` $$", 0],
    ["left open at the start", "```figure\n" + PLAIN, 0],
  ];
  for (const [name, text, count] of cases) {
    it(`${name}: drawn as the gateway's finder says`, async () => {
      const gateway = await import("../../../packages/gateway/src/draw/figure.ts");
      expect(gateway.figureBlocks(text)).toHaveLength(count);
      expect(figureBlocks(text)).toHaveLength(count);
      expect(drawn(text)).toBe(count);
    });
  }

  it("upper case: the prose after the block is prose, not the block's", () => {
    const html = renderToStaticMarkup(<MathText text={"```FIGURE\n" + SPEC + "\n```\n\nAfter."} />);
    expect(html).toContain("<p>After.</p>");
    expect(html).not.toContain("in it");
  });

  it("an old sketch left open at the start isn't drawn either", () => {
    expect(renderToStaticMarkup(<MathText text={'```sketch\nsun = circle "Sun"'} />)).not.toContain("<figure");
  });

  it("splits 200 KB of fences that never close quickly", () => {
    const text = "```figure\nA```".repeat(15_000);
    const started = performance.now();
    figureBlocks(text);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("a figure kept in a note, at the limits (FE4)", () => {
  const R = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const forest = (seed: number) => JSON.stringify({ type: "illustration", title: `Forest ${seed}`, parts: R(80, (i) => ({ tree: [10 + (i % 10) * 9, 95], angle: 90, length: 40, depth: 5, spread: 80, width: 3, seed: i + seed * 100, material: "wood" })) });

  it("keeps a figure too large for a picture as its block, with a short note, so the note isn't refused", async () => {
    const doc = await noteDoc(`Here:\n\n${fenced(forest(1))}\n\nDone.`);
    expect(JSON.stringify(doc).length).toBeLessThan(3_000_000);
    const types = (doc as { content: { type: string }[] }).content.map((n) => n.type);
    expect(types).toContain("codeBlock");
    expect(types).not.toContain("image");
    expect(JSON.stringify(doc)).toContain("too large to keep as a picture");
  });

  it("keeps pictures only while the note has room for them", async () => {
    const heart = JSON.stringify({ ...FLOW, title: "Small" });
    const doc = await noteDoc(R(3, () => fenced(heart)).join("\n\n"));
    expect((doc as { content: { type: string }[] }).content.filter((n) => n.type === "image")).toHaveLength(3);
  });

  it("draws no picture for a figure fence that never closes, as the gateway finds none", async () => {
    const doc = await noteDoc(`\`\`\`figure\n${spec(FLOW)}`);
    expect((doc as { content: { type: string }[] }).content.map((n) => n.type)).not.toContain("image");
    expect((await noteDoc("```FIGURE\n" + spec(FLOW) + "\n```") as { content: { type: string }[] }).content[0]!.type).toBe("image");
  });

  it("strips the timeline from a still: nothing plays in a picture", async () => {
    const still = figureStill(renderFigure, spec(STEPPED), { theme: "light" });
    expect(still.ok && still.svg).not.toContain("data-timeline");
  });
});

describe("many figures in one text (FE4)", () => {
  it("draws the first twelve, and offers to draw the rest", () => {
    const text = Array.from({ length: 15 }, (_, k) => fenced({ ...FLOW, title: `Flow ${k}` })).join("\n\n");
    const html = renderToStaticMarkup(<MathText text={text} />);
    expect((html.match(/class="figure-(loading|block)/g) ?? []).length).toBe(FIGURES_DRAWN);
    expect(html).toContain("3 more figures aren&#x27;t drawn.");
    expect(html).toContain(">Draw them</button>");
  });
});

describe("the phone keeps the stills it was sent (FE4)", () => {
  const still = { id: "aaaaaaaaaaaaaaaa", block: "{}", svg: "<svg/>", width: 10, height: 10, alt: "A figure", figure: true as const };

  it("shows one named only from what it kept, and tells the computer what it keeps", () => {
    const kept = new KeptStills();
    const q = { key: "q", group: "g", prompt: "p", typed: true };
    expect(kept.fill([{ ...q, figures: [still] }])[0]!.figures).toEqual([still]);
    expect(kept.names()).toEqual([still.id]);
    expect(kept.fill([{ ...q, figures: [{ id: still.id, kept: true }] }])[0]!.figures).toEqual([still]);
    // One it never had is left out.
    expect(kept.fill([{ ...q, figures: [{ id: "bbbbbbbbbbbbbbbb", kept: true }] }])[0]!.figures).toEqual([]);
  });
});

describe("the phone keeps every still of a long lesson (FE4)", () => {
  const still = (i: number) => ({ id: `id${String(i).padStart(14, "0")}`, block: `b${i}`, svg: "<svg/>", width: 1, height: 1, alt: "", figure: true as const });

  it("with 120 stills: nothing missing, and nothing sent again after the first poll", () => {
    const all = Array.from({ length: 120 }, (_, i) => still(i));
    const kept = new KeptStills();
    for (let poll = 0; poll < 4; poll++) {
      const has = new Set(kept.names());
      const questions = all.map((f, i) => ({ key: `q${i}`, group: "g", prompt: "p", typed: true, figures: [has.has(f.id) ? { id: f.id, kept: true as const } : f] }));
      const sentInFull = questions.filter((q) => !("kept" in q.figures[0]!)).length;
      expect(sentInFull).toBe(poll === 0 ? 120 : 0);
      const filled = kept.fill(questions);
      expect(filled.filter((q) => q.figures!.length === 0)).toHaveLength(0);
    }
  });

  it("never lets go of a still the current reply names, however many it names", () => {
    const kept = new KeptStills();
    const q = (figures: NonNullable<Parameters<KeptStills["fill"]>[0][number]["figures"]>) => [{ key: "q", group: "g", prompt: "p", typed: true, figures }];
    kept.fill(q(Array.from({ length: 150 }, (_, i) => still(i))));
    // The next reply names all 150 as kept, and a new one first: none of the 150 is let go for it.
    const named = [still(500), ...Array.from({ length: 150 }, (_, i) => ({ id: still(i).id, kept: true as const }))];
    expect(kept.fill(q(named))[0]!.figures).toHaveLength(151);
  });
});

describe("the card where a tutor's figure will be (D166)", () => {
  it("in a reply still streaming, says the figure is being drawn, then checked, with a spinner", () => {
    const drawing = renderToStaticMarkup(<MathText live text={"Here.\n\n```figure-status\ndrawing\n```\n\nAfter it."} />);
    expect(drawing).toContain("Drawing the figure…");
    expect(drawing).toContain('role="status"');
    expect(drawing).toContain("spinner");
    expect(drawing).toContain("After it.");
    expect(renderToStaticMarkup(<MathText live text={"```figure-status\nchecking\n```"} />)).toContain("Checking the drawing…");
  });

  it("anywhere else (a block the model wrote, a kept reply), and saying anything else, it shows nothing", () => {
    for (const html of [renderToStaticMarkup(<MathText text={"Before.\n\n```figure-status\ndrawing\n```\n\nAfter."} />), renderToStaticMarkup(<MathText live text={"Before.\n\n```figure-status\n<b>hi</b>\n```\n\nAfter."} />)]) {
      expect(html).not.toContain("spinner");
      expect(html).not.toContain("Drawing the figure");
      expect(html).not.toContain("hi");
      expect(html).toContain("After.");
    }
  });
});

it("draws native FigureScript motion in a figure fence", () => {
  const script = 'illustration "Beam"\nrect wood [20,47,60,6] id=beam\nmotion 2\ndrive beam turn="20*sin(2*pi*t)"';
  const [source] = figureBlocks(fenced(script));
  const still = figureStill(renderFigure, source!, { theme: "light" });
  expect(still.ok && still.svg).toContain("<svg");
});
