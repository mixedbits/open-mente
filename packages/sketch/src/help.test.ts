import { describe, expect, it } from "vitest";
import { read, SKETCH_BRIEF, SKETCH_HELP } from "./index.ts";

// SK13: the short help a tutor is given in every turn.
describe("the brief", () => {
  it("is short, and its example draws with no problems", () => {
    expect(SKETCH_BRIEF.length).toBeLessThan(SKETCH_HELP.length / 4);
    const example = /```sketch\n([\s\S]*?)```/.exec(SKETCH_BRIEF)![1]!;
    const scene = read(example);
    expect(scene.problems).toEqual([]);
    expect(scene.title).toBe("A request");
  });

  it("offers only what reads: each kind of statement it names draws with no problems", () => {
    const sketch = [
      'a = rect "A" blue fill dashed round',
      'b = circle "B" green',
      "c = ellipse 20 10",
      "d = dot",
      'e = text "words"',
      "f = arrow (0, 0) (20, 20)",
      'g = rect "G"',
      'h = rect "H"',
      "b right of a",
      "row c d e",
      "column g h",
      'a -> b "label"',
      "a --> g",
      "a <-> h",
      "g -- h",
      "step: One",
      "draw a",
      "fade in b",
      "highlight a",
      "flow a -> b",
      "move d to a",
    ].join("\n");
    expect(read(sketch).problems).toEqual([]);
    expect(read('p = rect "P"\nq = rect "Q"\nr = rect "R"\nring p q r').problems).toEqual([]);
    expect(read('p = rect "P"\nq = rect "Q"\nr = rect "R"\ns = rect "S"\ngrid 2 p q r s').problems).toEqual([]);
    expect(read('p = rect "P"\nq = rect "Q"\nr = rect "R"\np -> q\np -> r\nlayout tree').problems).toEqual([]);
  });
});
