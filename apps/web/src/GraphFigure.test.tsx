import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GraphCaption } from "./GraphFigure.tsx";
import { readGraphBlock } from "./graphBlock.ts";

const caption = (title: string) => renderToStaticMarkup(<GraphCaption spec={readGraphBlock(`title: ${title}\ny = x^2`)!} />);

describe("a graph's caption", () => {
  it("draws a formula in its title instead of showing its TeX", () => {
    const html = caption("The curve $y = x^2$ and its tangent");
    expect(html).toContain("katex");
    expect(html).not.toContain("$y");
    expect(html).toContain("The curve ");
  });

  it("keeps a plain title as it is", () => {
    expect(caption("A parabola and its tangent")).toContain("<strong>A parabola and its tangent</strong>");
  });

  it("says the value of an integral under the graph", () => {
    const html = renderToStaticMarkup(<GraphCaption spec={readGraphBlock("integral x^2 from 0 to 2")!} />);
    expect(html).toContain("graph-area-said");
    expect(html).toContain("The area under");
    expect(html).toContain("is 2.6667");
  });
});
