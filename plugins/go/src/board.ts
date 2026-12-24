import { createFigures } from "figurefactory";
import { go } from "figurefactory-go";
import { current, points, turn, type Game } from "./rules.ts";

const figures = createFigures({ kinds: [go] });
/** The position a game stands in, drawn. `width`: the widest it may be. */
export function draw(g: Game, { title = "", dark = false, marks = g.mark, width = 480 }: { title?: string; dark?: boolean; marks?: readonly string[]; width?: number } = {}) {
  const [black, white] = [points(current(g), "black").join(" "), points(current(g), "white").join(" ")];
  const result = figures.renderFigure(
    { type: "go", title: title || "Go", size: g.size, turn: turn(g), ...(black && { black }), ...(white && { white }), ...(marks.length && { mark: marks.join(" ") }) },
    { maxWidth: width, theme: dark ? "dark" : "light" },
  );
  if (!result.ok) throw Error("Cannot draw this position.");
  return result;
}
export function describe(g: Game) {
  return (
    g.size +
    "×" +
    g.size +
    " · " +
    turn(g) +
    " to play · " +
    g.rules +
    " ko · " +
    g.komi +
    " komi" +
    (g.handicap ? " · " + g.handicap + " handicap" : "")
  );
}
export function blockOf(g: Game) {
  const rows = ["kind: go.board", "size: " + g.size, "rules: " + g.rules, "komi: " + g.komi, "turn: " + g.start];
  if (g.mark.length) rows.push("mark: " + g.mark.join(" "));
  if (g.handicap) rows.push("handicap: " + g.handicap);
  for (const s of ["black", "white"] as const) {
    const stones = points(g.positions[0]!, s);
    if (stones.length) rows.push(s + ": " + stones.join(" "));
  }
  if (g.moves.length) rows.push("moves: " + g.moves.join(" "));
  return rows.join("\n");
}

/** The position alone, with none of the moves that led to it: for where a whole game is too long to tell. */
export function positionBlock(g: Game): string {
  return blockOf({ ...g, start: turn(g), handicap: 0, mark: [], positions: [current(g)], seen: [], moves: [] });
}
/** Where the stones stand and who is to play: what makes two boards the same. */
export function standingOf(g: Game): string {
  return [g.size, turn(g), points(current(g), "black").sort().join(" "), points(current(g), "white").sort().join(" ")].join("|");
}
/** The stones each side has taken. */
export function captured(g: Game): Record<"black" | "white", number> {
  const [first, now] = [g.positions[0]!, current(g)];
  const lost = (side: "black" | "white"): number =>
    points(first, side).length + g.moves.filter((p, n) => p !== "PASS" && (n % 2 === 0) === (side === g.start)).length - points(now, side).length;
  return { black: lost("white"), white: lost("black") };
}
