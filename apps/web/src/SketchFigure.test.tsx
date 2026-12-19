import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { textToDoc } from "./api/notes.ts";
import { MathText } from "./MathText.tsx";
import { readFileSync } from "node:fs";
import { CARD_HEIGHT, GROW_AT_MOST, INK_AT_MOST, read, still } from "@openmente/sketch";
import { EXPANDED_INK_AT_MOST, GivenSketches, ReplySketch, shownScale, sizedAt, SKETCH_FAILED } from "./SketchFigure.tsx";
import { keptText } from "./SpaceTutor.tsx";
import type { SpaceMessage } from "./api.ts";

const fenced = (lines: string) => "Here it is:\n\n```sketch\n" + lines + "\n```\n\nDone.";
const shown = (lines: string) => renderToStaticMarkup(<MathText text={fenced(lines)} />);

const STILL = 'title: The sun and the earth\nsun = circle "Sun" fill yellow\nearth = circle "Earth" fill blue\nrow sun earth';
const STEPS = 'step: The request arrives\napi = rect "API"\ndb = rect "Database"\nrow api db\napi -> db\npulse api\nstep: It is stored\nflow api -> db';

afterEach(() => vi.unstubAllGlobals());

/** The names of every attribute of every tag in some markup; fails when a "<" isn't the start of a well-formed tag. */
function attributeNames(html: string): string[] {
  const names: string[] = [];
  const tags = [...html.matchAll(/<\/?([a-zA-Z][\w:-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g)];
  expect(tags.length).toBe((html.match(/</g) ?? []).length);
  for (const tag of tags) {
    for (const attr of (tag[2] ?? "").matchAll(/\s+([\w:-]+)(?:="[^"]*")?/g)) names.push(attr[1]!);
  }
  return names;
}

describe("a sketch block in the text (SK2)", () => {
  it("is drawn as a picture, said in words, with no step controls when nothing moves: Expand alone (SK8)", () => {
    const html = shown(STILL);
    expect(html).toContain('<figure class="sketch">');
    // Its own size and least scale go to the page's styles, which fit it to its card and scroll it where it can't fit (DW2).
    expect(html).toMatch(/<div class="sketch-picture" style="--sketch-w:[\d.]+;--sketch-h:[\d.]+;--sketch-least:[\d.]+" role="img" aria-label="The sun and the earth\. Labelled: Sun, Earth\.">\s*<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toMatch(/<button type="button" class="sketch-expand" aria-haspopup="dialog">.*Expand<\/button>/);
    // The block's lines aren't shown as text.
    expect(html).not.toContain("row sun earth");
    expect(html).toContain("<p>Done.</p>");
  });

  it("has Back, Next and Replay for its steps and motion, keyboard buttons, and says which step it is on", () => {
    const html = shown(STEPS);
    expect(html).toContain('<button type="button" disabled="">Back</button>');
    expect(html).toContain("Step 1 of 2");
    expect(html).toContain('<button type="button">Next</button>');
    expect(html).toContain('<button type="button">Replay</button>');
    expect(html).toContain('<figcaption aria-live="polite">The request arrives</figcaption>');
    // One step that moves: Replay alone.
    const once = shown('a = circle "A"\nb = circle "B"\nrow a b\nmove a to b');
    expect(once).toContain(">Replay</button>");
    expect(once).not.toContain(">Next</button>");
  });

  it("under reduced motion shows each step as it ends: Back and Next, no Replay", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const html = shown(STEPS);
    expect(html).toContain(">Next</button>");
    expect(html).not.toContain(">Replay</button>");
    expect(html).toMatch(/<svg [^>]*>/);
  });

  it("says in a short line that it couldn't be drawn, without its text", () => {
    const html = shown("%%% <b>not</b> a sketch\n= = =");
    expect(html).toContain(SKETCH_FAILED.replace("'", "&#x27;"));
    expect(html).not.toContain("not</b>");
    expect(html).not.toContain("%%%");
    expect(html).not.toContain("<svg");
  });

  it("draws a sketch of solids only (it has no flat shapes)", () => {
    const html = shown('title: A cube\nview 3d\nbox 20 "Cube"');
    expect(html).not.toContain(SKETCH_FAILED.replace("'", "&#x27;"));
    expect(html).toContain('<figure class="sketch">');
    expect(html).toContain("<polygon");
  });

  it("puts nothing a writer typed into the page as markup", () => {
    const hostile = [
      "title: x</title><script>alert(1)</script>",
      'alt: "><img src=x onerror=alert(1)>',
      'a = rect "<img src=x onerror=alert(1)>" fill blue',
      'b = text "</text><foreignObject><iframe src=javascript:alert(1)>"',
      'c = circle "\' onmouseover=\'alert(1)"',
      "d = path \"M 0 0 L 10 0\\\" onload=\\\"alert(1)\"",
      "row a b c",
      "step: <script>alert(2)</script>",
      "pulse a",
    ].join("\n");
    const html = shown(hostile);
    expect(html).toContain("<svg");
    expect(html).not.toMatch(/<script|<img|<iframe|<foreignObject/i);
    // Every tag is one of the sketchbook's or the page's own, with no handler and no link among its attributes.
    const names = attributeNames(html);
    expect(names.filter((n) => /^on|href|src/i.test(n))).toEqual([]);
    // The words are there, as text.
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("on the phone is the still the computer drew, or drawn here as it ends; nothing moves", () => {
    const block = STEPS;
    const given = new Map([[block, { svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", width: 200, height: 120, alt: "An API and a database." }]]);
    const html = renderToStaticMarkup(
      <GivenSketches.Provider value={given}>
        <MathText text={fenced(block)} />
      </GivenSketches.Provider>,
    );
    expect(html).toContain('<div class="sketch-scroll" style="--sketch-w:200;--sketch-h:120;--sketch-least:0.917"><img class="drawing sketch" src="data:image/svg+xml;charset=utf-8,');
    expect(html).toContain('alt="An API and a database."');
    expect(html).not.toContain("<button");
    const drawnHere = renderToStaticMarkup(
      <GivenSketches.Provider value={new Map()}>
        <MathText text={fenced(STILL)} />
      </GivenSketches.Provider>,
    );
    expect(drawnHere).toMatch(/<div class="sketch-picture" style="--sketch-w:[\d.]+;--sketch-h:[\d.]+;--sketch-least:[\d.]+" role="img" aria-label="[^"]+"><svg /);
    expect(drawnHere).not.toContain("<button");
  });
});

describe("a kept reply's sketch (SK2)", () => {
  it("is kept in the note as its picture, with its words; one with nothing to draw stays as written", () => {
    const doc = textToDoc(`Look:\n\n\`\`\`sketch\n${STILL}\n\`\`\`\n\n\`\`\`sketch\n%%% nothing\n\`\`\``) as { content: { type: string; attrs?: { src: string; alt: string } }[] };
    expect(doc.content.map((n) => n.type)).toEqual(["paragraph", "image", "codeBlock"]);
    const image = doc.content[1]!.attrs!;
    expect(image.src.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);
    expect(image.alt).toContain("Sun");
  });

  it("keeps a sketch of solids only as its picture", () => {
    const doc = textToDoc("```sketch\nview 3d\nbox 20\n```") as { content: { type: string }[] };
    expect(doc.content.map((n) => n.type)).toEqual(["image"]);
  });

  it("under a research tutor's reply: the sketch, or a short line when it was lost, kept out of the note (SK9)", () => {
    expect(renderToStaticMarkup(<ReplySketch sketch={null} lost={true} />)).toBe(`<p class="sketch-failed muted">${SKETCH_FAILED.replace("'", "&#x27;")}</p>`);
    expect(renderToStaticMarkup(<ReplySketch sketch={null} lost={false} />)).toBe("");
    expect(renderToStaticMarkup(<ReplySketch sketch={STILL} lost={false} />)).toContain("Sun");
    const lost = { sentences: [{ text: "The sun is lit.", quote: null, sourceId: null, title: null, where: null }], sketch: null, sketchLost: true } as unknown as SpaceMessage;
    expect(keptText(lost)).not.toContain("sketch");
    expect(keptText(lost)).not.toContain(SKETCH_FAILED);
  });

  it("is kept from a research tutor's reply as its picture, after the reply's sentences", () => {
    const reply = { sentences: [{ text: "The sun is lit.", quote: null, sourceId: null, title: null, where: null }], sketch: STILL } as unknown as SpaceMessage;
    const doc = textToDoc(keptText(reply)) as { content: { type: string }[] };
    expect(doc.content.map((n) => n.type)).toEqual(["paragraph", "image"]);
  });
});

describe("a sketch fitted to its card (DW2)", () => {
  /** A rule's declarations in the app's styles. */
  function ruleOf(selector: string): string {
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    const at = css.indexOf(`\n${selector} {`);
    expect(at, selector).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  }

  it("gives the styles its own size and the least it is scaled: small text holds it at its own size", () => {
    const usual = still(read('a = rect "Orders API"')).svg;
    expect(sizedAt(usual)).toMatchObject({ "--sketch-least": 0.917 });
    const small = still(read('a = rect "Orders API" small')).svg;
    expect(sizedAt(small)).toMatchObject({ "--sketch-least": 1 });
    expect(sizedAt('<svg width="10000" height="1">')).toEqual({ "--sketch-w": 10000, "--sketch-h": 1, "--sketch-least": 0.917 });
    expect(sizedAt("")).toEqual({ "--sketch-w": 200, "--sketch-h": 120, "--sketch-least": 0.917 });
  });

  it("is fitted by the styles with the package's numbers: the card's width or its greatest height, and the most it grows", () => {
    const fit = `min(100%, calc(${CARD_HEIGHT}px * var(--sketch-w, 400) / var(--sketch-h, 240)), calc(var(--sketch-w, 400) * `;
    const least = "min-width: calc(var(--sketch-w, 400) * var(--sketch-least, 0.92) * 1px)";
    // Drawn here, its shapes grow and its ink doesn't; sent as an image, the whole picture grows no more than its ink may.
    expect(ruleOf(".sketch-picture svg")).toContain(`width: ${fit}${GROW_AT_MOST}px));`);
    expect(ruleOf(".math-text .drawing.sketch")).toContain(`width: ${fit}${INK_AT_MOST}px));`);
    for (const selector of [".sketch-picture svg", ".math-text .drawing.sketch", ".sketch-dialog .sketch-picture svg"]) expect(ruleOf(selector)).toContain(least);
    expect(EXPANDED_INK_AT_MOST).toBeGreaterThan(INK_AT_MOST);
  });

  it("measures how much larger a picture is shown from its box: fitted inside, so the lesser of across and down", () => {
    const size = { width: 200, height: 100, smallestText: 12 };
    expect(shownScale({ width: 600, height: 300 }, size)).toBe(3);
    expect(shownScale({ width: 1000, height: 300 }, size)).toBe(3);
    expect(shownScale({ width: 0, height: 0 }, size)).toBe(0);
  });
});
