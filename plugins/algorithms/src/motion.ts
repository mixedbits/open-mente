import type { Moves } from "./record.ts";

const LONG = 420;
const tilesOf = (board: Element) => new Map([...board.querySelectorAll<SVGGElement>("[data-k]")].map((tile) => [tile.dataset["k"]!, tile]));
const middle = (tile: SVGGElement) => {
  const { x, y, width, height } = tile.getBBox();
  // Bars differ in height: a tile's foot is what stands on its place.
  return { x: x + width / 2, y: y + height };
};

/** Draws the next step over the last: the values it moved go from where they were, new ones appear, and the code's names slide along. */
export function draw(board: HTMLElement, svg: string, moved: Moves | null): void {
  const before = new Map(moved ? [...tilesOf(board)].map(([key, tile]) => [key, middle(tile)]) : []);
  board.innerHTML = svg;
  if (!moved || !before.size) return;
  for (const [key, tile] of tilesOf(board)) {
    const from = before.get(moved[key] ?? key);
    const to = middle(tile);
    const timing = { duration: LONG, easing: "cubic-bezier(.3,.7,.2,1)" };
    const isStill = from && Math.abs(from.x - to.x) + Math.abs(from.y - to.y) <= 1;
    // A link stays under the nodes, and shows once they are where it joins them.
    if (key.startsWith("e:")) {
      if (!isStill) tile.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], timing);
    } else if (!from) tile.animate([{ opacity: 0 }, { opacity: getComputedStyle(tile).opacity }], timing);
    else if (!isStill) {
      tile.parentNode!.append(tile);
      tile.animate([{ transform: `translate(${from.x - to.x}px,${from.y - to.y}px)` }, { transform: "none" }], timing);
    }
  }
}
