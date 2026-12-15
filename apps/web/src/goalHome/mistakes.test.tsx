import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Mistakes, mistakesCount } from "../practice/Mistakes.tsx";
import { MIX_UP_ADVICE, rowMistakes, rowMistakesTitle, SLIP_ADVICE } from "./mistakes.ts";

describe("patterns in mistakes (GI4)", () => {
  it("shows a concept's open mix-ups and its slips on its row, apart", () => {
    expect(rowMistakes(["thinks a limit is the value at the point", "drops the constant"], ["copied 3 as 8"])).toBe("Mix-up: the idea that a limit is the value at the point (+1) · 1 slip in the steps");
    expect(rowMistakes([], ["a", "b"])).toBe("2 slips in the steps");
    expect(rowMistakes(undefined, undefined)).toBeNull();
    const title = rowMistakesTitle(["drops the constant"], ["copied 3 as 8"]);
    expect(title).toContain("Mix-up: drops the constant");
    expect(title).toContain(MIX_UP_ADVICE);
    expect(title).toContain("Slip: copied 3 as 8");
    expect(title).toContain(SLIP_ADVICE);
  });

  it("lists them on the concept's page with what to do about each kind", () => {
    expect(mistakesCount(1, 2)).toBe("1 mix-up · 2 slips in the steps");
    const html = renderToStaticMarkup(<Mistakes mixUps={["thinks $x^2$ is always positive"]} slips={["dropped a sign"]} />);
    expect(html).toContain("Your mistakes here: 1 mix-up · 1 slip in the steps");
    expect(html).toContain("katex");
    expect(html).toContain("dropped a sign");
    expect(html).toContain("Slips in the steps, not in the idea");
    expect(html).toContain("Trouble with the idea itself");
    expect(renderToStaticMarkup(<Mistakes mixUps={[]} slips={[]} />)).toBe("");
  });
});
