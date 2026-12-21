import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dueLine, Homework, mergeNext } from "./Homework.tsx";

describe("homework (HW1a)", () => {
  it("joins a question to the next, with both workings", () => {
    const qs = [
      { label: "1", prompt: "a", working: "x" },
      { label: "2", prompt: "b", working: "" },
      { label: "3", prompt: "c", working: "z" },
    ];
    expect(mergeNext(qs, 0)).toEqual([{ label: "1", prompt: "a\n\nb", working: "x" }, qs[2]]);
    expect(mergeNext(qs, 1)).toEqual([qs[0], { label: "2", prompt: "b\n\nc", working: "z" }]);
    expect(mergeNext(qs, 2)).toEqual(qs);
  });

  it("says when it is due against today", () => {
    expect(dueLine(null, "2027-01-10")).toBeNull();
    expect(dueLine("2027-01-10", "2027-01-10")).toBe("Due today");
    expect(dueLine("2027-01-12", "2027-01-10")).toMatch(/^Due Jan 12$/);
    expect(dueLine("2027-01-03", "2027-01-10")).toMatch(/^Was due Jan 3$/);
    expect(dueLine("2028-01-03", "2027-01-10")).toMatch(/^Due Jan 3, 2028$/);
  });

  it("offers to add an assignment", () => {
    const html = renderToStaticMarkup(<Homework slug="g" lessons={[]} />);
    expect(html).toContain("<h2>Homework</h2>");
    expect(html).toContain("Add an assignment");
  });
});
