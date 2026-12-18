import { SKETCH_HELP } from "@openmente/sketch";
import { describe, expect, it } from "vitest";
import { asksToDraw, SKETCH_HELP_TOKENS, sketchBlocks, sketchHelpFor, sketchIn } from "./sketch.ts";

describe("a turn that asks for a picture (SK2)", () => {
  it("is one that asks to draw, sketch, visualize, diagram or show", () => {
    for (const asked of [
      "Can you draw the water cycle?",
      "Draw it again, bigger",
      "a drawing of a cell would help",
      "Sketch how a request reaches the database",
      "could you visualise the orbit",
      "Visualize this for me",
      "make a diagram of the process",
      "diagram the steps",
      "Show me how the gears turn",
      "show us the layers",
    ]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("is asked in Spanish, Portuguese, French, German and Italian too", () => {
    for (const asked of ["¿Puedes dibujar el ciclo del agua?", "Dibújame una célula", "Desenhe o sistema solar", "Dessine le cycle de l'eau", "Zeichne bitte den Wasserkreislauf", "Skizziere das", "Disegna una cellula", "muéstrame el proceso", "montre-moi les couches", "Zeig mir die Schichten"]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("isn't a question that only uses a word like it", () => {
    for (const asked of ["What is the drawback of this method?", "Why did they withdraw?", "Show that x = 2 is a root.", "Explain the showcase", "How does a drawbridge work?", "Bezeichnung von Zellen", "What's on the screen?"]) {
      expect(asksToDraw(asked), asked).toBe(false);
    }
  });

  it("carries the help after the learner's words, and nothing otherwise", () => {
    expect(sketchHelpFor("What is a cell?")).toBe("");
    const help = sketchHelpFor("Draw a cell", 'Put it in "reply".');
    expect(help.startsWith("\n\n(The learner asks for a picture. ")).toBe(true);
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

  it("is nothing for a block with nothing to draw", () => {
    expect(sketchIn("%%% not a sketch")).toBeNull();
    expect(sketchIn("")).toBeNull();
    expect(sketchBlocks("```geometry\nA = (0, 0)\n```")).toEqual([]);
  });

  it("has the writer's text only as escaped text", () => {
    const drawn = sketchIn('title: x</title><script>alert(1)</script>\nalt: "><svg onload=alert(1)>\na = rect "<b onclick=alert(1)>hi</b>"\nb = text "&amp; \' \\""')!;
    expect(drawn.svg).not.toMatch(/<script|<b[ >]|<svg[^>]*onload/i);
    expect(drawn.svg).not.toMatch(/<[^>]*\son\w+=/i);
    expect(drawn.svg).toContain("&#60;b onclick=alert(1)&#62;hi&#60;/b&#62;");
  });
});
