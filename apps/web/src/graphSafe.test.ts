import { describe, expect, it } from "vitest";
import { readGraph, readGraphs } from "./graph.ts";
import { budget } from "./graphSafe.ts";
import { liftExactTimeLimits } from "./graphLimit.ts";

// What a limit reads as mustn't depend on how busy the machine is (T11).
liftExactTimeLimits();

/** How long reading something takes, in milliseconds, and what it said. */
function timedRead(text: string): { ms: number; said: string } {
  const start = performance.now();
  let said = "read";
  try {
    readGraphs(text);
  } catch (e) {
    said = (e as Error).message;
  }
  return { ms: performance.now() - start, said };
}

describe("heavy expressions stop with a message (GC7)", () => {
  it("stops a list or a range at once, instead of building it", () => {
    for (const text of ["y = range(0, 1e9)", "y = 1:1e9", "a = range(0, 1e9)\ny = a*x", "lim x->0 sum(range(0, 1e9))", "y = zeros(1e5, 1e5)"]) {
      const { ms, said } = timedRead(text);
      // (Refused before anything is built: well under a second, where building it took minutes. Generous for a busy machine.)
      expect(ms, text).toBeLessThan(2000);
      expect(said, text).toMatch(/arithmetic only|isn't a function the graph knows/);
    }
  });

  it("says what isn't read: lists, assignments, text, functions it doesn't know", () => {
    expect(() => readGraph("y = [1, 2]")).toThrow(/a list in square brackets/);
    expect(() => readGraph('y = "x"')).toThrow(/not text in quotes/);
    expect(() => readGraph("y = evaluate(x)")).toThrow(/evaluate isn't a function the graph knows/);
    expect(() => readGraph(`y = ${Array.from({ length: 900 }, () => "x").join(" + ")}`)).toThrow(/too long/);
    expect(timedRead("y = x > 0 and true").said).not.toMatch(/text in quotes/);
  });

  it("keeps reading what a calculator does", () => {
    for (const text of ["f(x) = tanh(x)\ny = f'(x)", "f(x) = x^2*exp(-x)/(1+x)\ny = f'''(x)", "y = sin(x)^2 + log(x, 2) + nthRoot(x, 3)", "y = max(x, 0) + mod(x, 2)", "y = x > 0 ? x : -x", "y = 5!", "x^2 + y^2 = 9", "y = erf(x)"]) expect(timedRead(text).said, text).toBe("read");
  });

  it("stops a drawing that runs past its time with every later value NaN", () => {
    const { state, timed } = budget(0);
    const f = timed((x: number) => x);
    let last = 0;
    for (let i = 0; i < 300; i++) last = f(1);
    expect(state.over).toBe(true);
    expect(last).toBeNaN();
  });
});
