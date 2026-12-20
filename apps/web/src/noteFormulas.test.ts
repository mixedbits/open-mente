import { describe, expect, it } from "vitest";
import { formulaSpans, typedFormula, withFormulas } from "./noteFormulas.ts";

const text = (t: string, marks?: { type: string }[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const para = (...content: Record<string, unknown>[]) => ({ type: "paragraph", content });
const doc = (...content: Record<string, unknown>[]) => ({ type: "doc", content });
const math = (tex: string) => ({ type: "math", attrs: { tex } });

describe("formulas written in a note's own text", () => {
  it("finds $…$ and $$…$$, and leaves a price's dollar sign", () => {
    expect(formulaSpans("A proof of $P \\Rightarrow Q$ from $P$.").map((s) => s.tex)).toEqual(["P \\Rightarrow Q", "P"]);
    expect(formulaSpans("$$\\int 2x\\,dx = x^2 + C$$")).toEqual([{ from: 0, to: 25, tex: "\\int 2x\\,dx = x^2 + C" }]);
    expect(formulaSpans("It costs $5 and $6 now.")).toEqual([]);
    expect(formulaSpans("Paid \\$5 for $x$.").map((s) => s.tex)).toEqual(["x"]);
  });

  it("shows a note saved with raw formulas typeset, keeping marks, code and the rest as they were", () => {
    const before = doc(para(text("A proof of $P \\Rightarrow Q$ is a chain.")), para(text("$$\\int 2x\\,dx$$", [{ type: "bold" }])), { type: "codeBlock", content: [text("echo $HOME$")] }, para(text("$x$", [{ type: "code" }])));
    expect(withFormulas(before)).toEqual(
      doc(para(text("A proof of "), math("P \\Rightarrow Q"), text(" is a chain.")), para(math("\\int 2x\\,dx")), { type: "codeBlock", content: [text("echo $HOME$")] }, para(text("$x$", [{ type: "code" }]))),
    );
    // Nothing to change: the same document.
    const plain = doc(para(text("It costs $5 and $6.")), para(math("x")));
    expect(withFormulas(plain)).toBe(plain);
  });

  it("turns a formula into one as its closing $ is typed, not a price, and waits for a $$'s second $", () => {
    expect(typedFormula("so $x^2$")).toEqual({ index: 3, text: "$x^2$", tex: "x^2" });
    expect(typedFormula("so $x^2")).toBeNull();
    expect(typedFormula("from $5 to $")).toBeNull();
    expect(typedFormula("$$x$")).toBeNull();
    expect(typedFormula("$$x$$")).toEqual({ index: 0, text: "$$x$$", tex: "x" });
    // A price range isn't a formula while it is typed; nor is anything starting with a digit, until the note is opened again.
    expect(typedFormula("Tickets $5-$")).toBeNull();
    expect(typedFormula("so $2x$")).toBeNull();
    // A formula typed straight after another (shown as "$a$" in the line's text).
    expect(typedFormula("$a$$x$")).toEqual({ index: 3, text: "$x$", tex: "x" });
  });
});
