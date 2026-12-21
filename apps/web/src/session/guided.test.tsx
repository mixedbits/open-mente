import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionSource, SessionView } from "../api.ts";
import { guidedStep, lessonReadings } from "./guidedStep.tsx";
import { stepLabel } from "./SessionSteps.tsx";

const src = (id: number, copy = true): SessionSource => ({ id, title: `Reading ${id}`, locator: id === 1 ? "page 3" : null, copy }) as unknown as SessionSource;
const lesson = { title: "Induction", objectives: ["Prove a statement by induction."], intro: "Read page 3.", sections: [], guided: true };
const session = (over: Partial<SessionView> = {}) => ({ lesson, reading: src(1), sources: [src(1), src(2), src(3, false), { ...src(4), scan: true }], ...over }) as unknown as SessionView;

describe("a guided lesson (GU1b)", () => {
  it("reads its assigned reading first, then its other resources with a copy (a scan's pages too, GU3c), each once", () => {
    expect(lessonReadings(session()).map((s) => s.id)).toEqual([1, 2, 4]);
    expect(lessonReadings(session({ reading: null } as never)).map((s) => s.id)).toEqual([1, 2, 4]);
  });

  it("shows what it is for, the readings as tabs, and I've read it", () => {
    const html = renderToStaticMarkup(
      guidedStep({ lesson: lesson as never, readings: lessonReadings(session()), open: 1, reading: <div id="the-reading" />, practiceNext: false, practiceCost: undefined, onPick: () => {}, onNext: () => {} }),
    );
    expect(html).toContain("Prove a statement by induction.");
    expect(html).toContain("1. Reading 1 (page 3)");
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('id="the-reading"');
    expect(html).toContain("I&#x27;ve read it, check me");
  });

  it("shows no tabs for one reading", () => {
    const html = renderToStaticMarkup(guidedStep({ lesson: lesson as never, readings: [src(1)], open: 1, reading: null, practiceNext: false, practiceCost: undefined, onPick: () => {}, onNext: () => {} }));
    expect(html).not.toContain("guided-readings");
  });

  it("calls its learn step Reading", () => {
    expect(stepLabel("learn", session())).toBe("Reading");
    expect(stepLabel("learn", session({ lesson: { ...lesson, guided: undefined } } as never))).toBe("Explanation");
    expect(stepLabel("check", session())).toBe("Check");
  });
});

describe("a scan's pages kept as pictures (GU3c)", () => {
  it("are those its row names when the PDF has them, else its first, at most thirty", async () => {
    const { scanPages } = await import("../CourseResources.tsx");
    expect(scanPages("12–14", 40)).toEqual([12, 13, 14]);
    expect(scanPages("p. 4", 40)).toEqual([4]);
    expect(scanPages("pages 30-90", 40)).toEqual(Array.from({ length: 11 }, (_, i) => 30 + i));
    expect(scanPages(null, 3)).toEqual([1, 2, 3]);
    expect(scanPages("Chapter 2", 50)).toHaveLength(30);
    // Printed numbers past the PDF's end: its first pages instead.
    expect(scanPages("120–130", 20)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});
