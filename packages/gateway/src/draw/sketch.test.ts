import { SKETCH_HELP } from "@openmente/sketch";
import { describe, expect, it } from "vitest";
import { asksToDraw, SKETCH_HELP_TOKENS, sketchBlocks, sketchHelpFor, sketchIn, sketchOnPaper } from "./sketch.ts";

describe("a turn that asks for a picture (SK2)", () => {
  it("is one that asks to draw, sketch, visualize, illustrate, or for a picture or a diagram to be made", () => {
    for (const asked of [
      "draw the water cycle",
      "Can you draw the water cycle?",
      "Draw it again, bigger",
      "sketch the system",
      "could you visualise the orbit",
      "visualize the data flow",
      "illustrate the cycle",
      "diagram the steps",
      "make a picture of it",
      "make me a diagram of the cell",
      "Could you make a chart of the results?",
      "show me what a neuron looks like",
      "show me a picture of a cell",
    ]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("is asked in Spanish, Portuguese, French, German and Italian too", () => {
    for (const asked of ["¿Puedes dibujar el ciclo del agua?", "Dibújame una célula", "esquema del proceso", "Desenhe o sistema solar", "Dessine le cycle de l'eau", "faire un schéma", "Zeichne bitte den Wasserkreislauf", "Skizziere das", "Disegna una cellula", "muéstrame un diagrama del proceso"]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("isn't a question that only uses a word like it", () => {
    for (const asked of [
      "show me how to solve 2x+3=7",
      "Can you show me why x=2?",
      "show me the proof that x = 2",
      "Show that x = 2 is a root.",
      "What does the diagram on page 3 mean?",
      "Why is the sketch in the paper wrong?",
      "draw a conclusion from the passage",
      "the author draws on Kant",
      "How do I draw blood safely?",
      "What is the drawback of this method?",
      "Why did they withdraw?",
      "Zeig mir die Lösung",
      "Mostrami la dimostrazione",
      "Zeichnung im Text erklären",
    ]) {
      expect(asksToDraw(asked), asked).toBe(false);
    }
  });

  it("carries the help after the learner's words, and nothing otherwise", () => {
    expect(sketchHelpFor("What is a cell?")).toBe("");
    const help = sketchHelpFor("Draw a cell", 'Put it in "reply".');
    // It offers a picture; it doesn't say the learner asked for one.
    expect(help.startsWith("\n\n(If a picture would help answer this, you can draw one: ")).toBe(true);
    expect(help).not.toContain("The learner asks");
    expect(help).toContain(SKETCH_HELP);
    expect(help.endsWith(' Put it in "reply".)')).toBe(true);
    // The estimate counts at least all of it.
    expect(SKETCH_HELP_TOKENS * 4).toBeGreaterThanOrEqual(help.length);
  });
});

describe("a sketch's still (SK2)", () => {
  it("is drawn here, with no page, as it ends, with its words and size", () => {
    const [block] = sketchBlocks('Look:\n\n```sketch\na = rect "Sun" fill yellow\nb = circle "Earth"\nrow a b\na -> b\nstep: It moves\nmove b by (0, 20)\n```\n\nok');
    const drawn = sketchIn(block!);
    expect(drawn!.svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 [\d.]+ [\d.]+" width="[\d.]+" height="[\d.]+"/);
    expect(drawn!.width).toBeGreaterThan(0);
    expect(drawn!.height).toBeGreaterThan(0);
    expect(drawn!.alt).toContain("Sun to Earth");
  });

  it("is drawn for a sketch of solids only (it has no flat shapes)", () => {
    const drawn = sketchIn('title: A cube\nview 3d\nbox 20 "Cube"');
    expect(drawn).not.toBeNull();
    expect(drawn!.svg).toContain("<polygon");
  });

  it("is nothing for a block with nothing to draw", () => {
    expect(sketchIn("%%% not a sketch")).toBeNull();
    expect(sketchIn("")).toBeNull();
    expect(sketchBlocks("```geometry\nA = (0, 0)\n```")).toEqual([]);
  });

  it("has the writer's text only as escaped text", () => {
    const drawn = sketchIn('title: x</title><script>alert(1)</script>\nalt: "><svg onload=alert(1)>\na = rect "<b onclick=alert(1)>hi</b>"\nb = text "&amp; \' \\""')!;
    expect(drawn.svg).not.toMatch(/<script|<b[ >]|<svg[^>]*onload/i);
    expect(drawn.svg).not.toMatch(/<[^>]*\son\w+=/i);
    // A long label is wrapped at its spaces (SK12), each line escaped.
    expect(drawn.svg).toContain(">&#60;b</tspan>");
    expect(drawn.svg).toContain(">onclick=alert(1)&#62;hi&#60;/b&#62;</tspan>");
  });
});

describe("a sketch fitted to a column on paper (DW2)", () => {
  const SMALL = 'a = rect "Sun" fill yellow\nb = circle "Earth"\nrow a b\na -> b';
  const sizes = (svg: string, name: string) => [...svg.matchAll(new RegExp(` ${name}="([\\d.]+)"`, "g"))].map((m) => Number(m[1]));

  it("fills the column or the greatest height, with its text grown no more than 1.25 times", () => {
    const plain = sketchIn(SMALL)!;
    const fitted = sketchOnPaper(SMALL, 460)!;
    // 400 px is 300 points: the tallest a picture is made.
    expect(Math.max(fitted.width / 460, fitted.height / 300)).toBeGreaterThanOrEqual(0.7);
    expect(fitted.width).toBeLessThanOrEqual(460.01);
    expect(fitted.height).toBeLessThanOrEqual(300.01);
    expect(fitted.width / fitted.height).toBeCloseTo(plain.width / plain.height, 3);
    // On the page, its text is its written size times 1.25 (and 0.75 points a pixel), though the picture is larger.
    const scale = fitted.width / 0.75 / plain.width;
    expect(scale).toBeGreaterThan(1.25);
    const written = sizes(plain.svg, "font-size");
    const drawn = sizes(fitted.svg, "font-size");
    expect(drawn).toHaveLength(written.length);
    drawn.forEach((size, k) => expect((size * scale) / written[k]!).toBeCloseTo(1.25, 1));
  });

  it("shrinks a picture wider than the column to it (paper can't scroll), and draws nothing for an empty block", () => {
    const boxes = Array.from({ length: 12 }, (_, k) => `b${k} = rect "A box with a long name ${k}"`).join("\n");
    const wide = sketchOnPaper(`${boxes}\nrow ${Array.from({ length: 12 }, (_, k) => `b${k}`).join(" ")}`, 460)!;
    expect(wide.width).toBeCloseTo(460, 3);
    expect(sizes(wide.svg, "font-size")).toEqual(sizes(wide.svg, "font-size").map(() => 12));
    expect(sketchOnPaper("", 460)).toBeNull();
    expect(sketchOnPaper("nothing to draw here", 460)).toBeNull();
  });
});
