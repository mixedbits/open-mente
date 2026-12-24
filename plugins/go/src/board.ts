import { createFigures } from "figurefactory";
import { go } from "figurefactory-go";
import { current, points, turn, type Game } from "./rules.ts";

const figures = createFigures({ kinds: [go] });
export function draw(g: Game, dark = false, marks = g.mark) {
  const black = points(current(g), "black").join(" "),
    white = points(current(g), "white").join(" ");
  const result = figures.renderFigure(
    {
      type: "go",
      size: g.size,
      turn: turn(g),
      ...(black && { black }),
      ...(white && { white }),
      ...(marks.length && { mark: marks.join(" ") }),
    },
    { maxWidth: 480, theme: dark ? "dark" : "light" },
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
