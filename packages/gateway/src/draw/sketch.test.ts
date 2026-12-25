import { describe, expect, it } from "vitest";
import { asksToDraw, sketchBlocks, sketchIn } from "./sketch.ts";

describe("a turn that asks for a picture (SK2)", () => {
  it("is one that asks to draw, sketch, visualize, illustrate, or for a picture or a diagram to be made", () => {
    for (const asked of [
      "draw the water cycle",
      "Can you draw the water cycle?",
      "Draw it again, bigger",
      "sketch the system",
      "could you visualize the orbit",
      "visualize the data flow",
      "illustrate the cycle",
      "diagram the steps",
      "make a picture of it",
      "make me a diagram of the cell",
      "Could you make a chart of the results?",
      "show me what a neuron looks like",
      "show me a picture of a cell",
      // A slip in the verb still asks, and so does a picture asked for in other words.
      "dram me a diagram",
      "drwa me a quick sketch",
      "a diagram please",
      "show it as a diagram",
      "explain OLTP with a figure",
      "put this into a flowchart",
    ]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("is asked in Spanish, Portuguese, French, German and Italian too", () => {
    for (const asked of ["¿Puedes dibujar el ciclo del agua?", "Dibújame una célula", "esquema del proceso", "Desenhe o sistema solar", "Dessine le cycle de l'eau", "faire un schéma", "Zeichne bitte den Wasserkreislauf", "Skizziere das", "Disegna una cellula", "muéstrame un diagrama del proceso"]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("is one that asks for an animation, in each of the six languages", () => {
    for (const asked of [
      "Animate how a four-stroke engine works, step by step",
      "Can you animate the water cycle?",
      "make an animation of the heart",
      "An animation of mitosis would help.",
      "Haz una animación del ciclo del agua",
      "Quiero una animación de la mitosis",
      "Fais une animation du cycle de l'eau",
      "Je voudrais une animation de la photosynthèse",
      "Mach eine Animation vom Herz",
      "Ich hätte gern eine Animation vom Herzschlag",
      "Fammi un'animazione del motore",
      "Vorrei un'animazione della mitosi",
      "Faça uma animação do ciclo da água",
      "Quero uma animação da mitose",
    ]) {
      expect(asksToDraw(asked), asked).toBe(true);
    }
  });

  it("isn't a question that only uses a word for animation, or asks for steps", () => {
    for (const asked of [
      "Explain step by step how to solve 2x+3=7",
      "Tell me about the history of animation",
      "What is suspended animation?",
      "They had an animated discussion.",
      "Animated films are popular.",
      "Animate and inanimate objects differ how?",
      "Explícalo paso a paso",
      "Anímate, tú puedes",
      "La animación japonesa es popular",
      "Qui va animer la réunion ?",
      "Explique-le étape par étape",
      "Erklär es Schritt für Schritt",
      "Er hat mich animiert, mehr zu lernen",
      "Wie kann ich meine Schüler animieren?",
      "Wie animiere ich mein Team?",
      "Was bedeutet animieren?",
      "Animiere deine Freunde zum Mitmachen",
      "Die Animation der Fans war laut",
      "Do animation jobs pay well?",
      "Do the animation jobs pay well?",
      "Animate, as an adjective, means living.",
      "Animate subjects take this verb form.",
      "Are animate entities agents?",
      "the animation of the crowd was amazing",
      "Who did the animation of the crowd scenes?",
      "animation de réunion",
      "Qui s'occupe de l'animation de la soirée ?",
      "la animación de la fiesta fue genial",
      "¿Quién hace la animación de la fiesta?",
      "Hay que hacer la animación de la fiesta",
      "a animação da torcida foi incrível",
      "Quem faz a animação da festa?",
      "un corso di animazione digitale",
      "Il villaggio ha un'animazione divertente",
      "l'animazione della festa",
      "Die Animationsbranche wächst",
      "L'anima del poeta",
      "Spiegalo passo per passo",
      "Eu gosto de anime",
      "Explique passo a passo",
    ]) {
      expect(asksToDraw(asked), asked).toBe(false);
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
      "The diagram on page 3 shows the flow; what does it mean?",
      "Tell me about the figure in chapter 2",
      "Give me a number: how many rows does it scan?",
      "Does the paper have a diagram of the cache?",
      // A picture's words with another meaning, or a picture only mentioned.
      "How is it stored in a schema?",
      "Explain the join in a schema like this one",
      "Is this result reported in a figure or a table?",
      "Why do they plot it in a chart instead of a table?",
      "Is the X shown as a figure in section 2?",
      "Can you give me a rough figure?",
      "give me a ballpark figure",
      "Give me a figure for the error rate",
      "Tell me a figure of merit for this",
      "Is that as a percentage figure?",
      "as a figure of speech",
      "in a sketch comedy",
      "with a visual impairment",
      "He was in a picture with her",
      "Help me a figure out",
    ]) {
      expect(asksToDraw(asked), asked).toBe(false);
    }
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
