import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { landing, MaterialSwitch, moved } from "./SpaceMaterials.tsx";

describe("a space's materials put in another order", () => {
  it("moves one up or down, and leaves the list it was given", () => {
    const list = ["a", "b", "c", "d"];
    expect(moved(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moved(list, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("lands past each row whose middle it has crossed, whatever their heights, and never past the ends", () => {
    // The second title wraps, so its row is taller.
    const rows = [{ top: 0, height: 40 }, { top: 50, height: 80 }, { top: 140, height: 40 }];
    expect(landing(rows, 0, 0)).toBe(0);
    expect(landing(rows, 0, 49)).toBe(0);
    expect(landing(rows, 0, 51)).toBe(1);
    expect(landing(rows, 0, 900)).toBe(2);
    expect(landing(rows, 2, -49)).toBe(2);
    expect(landing(rows, 2, -51)).toBe(1);
    expect(landing(rows, 2, -900)).toBe(0);
    expect(landing(rows, 1, 11)).toBe(1);
    expect(landing(rows, 1, 31)).toBe(2);
    expect(landing(rows, 1, -31)).toBe(0);
  });
});

it("puts the current title and resource count inside one disclosure button", () => {
  const html = renderToStaticMarkup(<MaterialSwitch title="Chapter one" count={3} onExpand={() => {}} />);
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toMatch(/^<button [^>]*aria-expanded="false"[^>]*>.*>Chapter one<.*Switch \(3\).*<\/button>$/);
});
