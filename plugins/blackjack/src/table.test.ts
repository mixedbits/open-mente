import { test, expect } from "vitest";
import { answer } from "./answer.ts";
import { actions, total, net } from "./rules.ts";
import { cardsOnly, table, draw } from "./table.ts";
const block = (player: string, dealer: string, moves = "") =>
  "kind: blackjack.table\nplayer: " + player + "\ndealer: " + dealer + (moves ? "\nmoves: " + moves : "");
const recorded = (player: string, dealer: string, moves: string) => table(block(player, dealer, moves)).frames.at(-1)!;
test("soft aces become hard only as needed", () => {
  expect(total(["As", "Ah", "9d"])).toEqual({ value: 21, soft: true });
  expect(total(["As", "Ah", "9d", "Th"])).toEqual({ value: 21, soft: false });
});
test.each<[string, string, string, (number | null)[]]>([
  ["AsTc", "6d", "/ 5h", [15]],
  ["AsTc", "Ah", "/ Kd", [0]],
  ["5s6c", "6d", "dTh / Ts 9c", [20]],
  ["Ts6d", "Ah", "r", [-5]],
  ["Ts6d", "As", "s / 6c", [-10]],
  ["Th9d", "6s", "s / 5c", [null]],
  ["Tc7s", "6s", "s / 5c 6h", [0]],
  ["Tc7s", "6s", "h6c", [-10]],
  ["8s8d", "6d", "p3sKh dTh s / Ts 3d", [20, -10]],
  ["AsAd", "6d", "pTs8s / Ts 4d", [10, -10]],
  ["TsTd", "As", "pAcAd / 9c", [10, 10]],
  ["5s6c", "Ad", "s / Ts", [-10]],
])("settles %s against %s after %s", (player, dealer, moves, expected) => {
  const f = recorded(player, dealer, moves);
  expect(f.hands.map((h) => net(f, h))).toEqual(expected);
});
test("action availability follows the active split hand", () => {
  const t = table(block("8s8d", "6d", "p3sKh dTh s"));
  expect(actions(t.frames[0]!)).toContain("split");
  expect(actions(t.frames[1]!)).toEqual(["hit", "stand", "double"]);
  expect(actions(t.frames.at(-1)!)).toEqual([]);
});
test("unrevealed draws cannot change a visible SVG", () => {
  const a = table(block("5s6c", "6d", "dTh / Ts 9c"));
  const b = table(block("5s6c", "6d", "dTh / Kh 8s"));
  for (let i = 0; i <= 1; i++) expect(draw(a, i)).toBe(draw(b, i));
  expect(draw(a, 2)).not.toBe(draw(b, 2));
});
test.each(["p3sKh", "s / As 2d", "s hAc", "h2h d3h", "h2h r", "/ Ts", "s /", "<img>", "__proto__", "h2c ".repeat(61)])(
  "invalid moves %#",
  (moves) => {
    expect(() => table(block("5s6c", "6d", moves))).toThrow();
  },
);
test("with blackjack the dealer ends the hand before the player plays", () => {
  for (const [up, hole] of [["Ad", "Ts"], ["Kd", "As"]] as const) {
    for (const played of ["dTh", "h5h s", "r", "h2c s"])
      expect(() => table(block("5s6c", up, played + " / " + hole))).toThrow(/looks for blackjack/);
    expect(() => table(block("5s6c", up, "s / " + hole))).not.toThrow();
  }
  expect(() => table(block("AsTc", "Ad", "/ Ts"))).not.toThrow();
});
test("six-deck limit, bet limit, duplicate rows and unsafe text", () => {
  expect(() => table(block("2s2s", "2s", "h2s h2s h2s h2s"))).toThrow(/six-deck/);
  for (const row of ["bet: 1000001", "player: AsTc", "constructor: x", "bet: -1", "moves: <svg>"])
    expect(() => table(block("5s6c", "6d") + "\n" + row)).toThrow();
  expect(draw(table(block("5s6c", "6d") + "\ntitle: <script>"), 0)).not.toContain("<script>");
});
test("lesson checks only flag malformed blackjack tables", () => {
  const check = (text: string) =>
    answer({ method: "check", id: 1, place: "lesson", text: "Deal\n```interactive\n" + text + "\n```" });
  expect(check(block("As6c", "6d", "s / Ts 2c"))).toEqual({ ok: true });
  expect(check(block("As6c", "6d", "s / As 2c"))).toMatchObject({ ok: false });
  expect(check("kind: other.table")).toEqual({ ok: true });
});
test("fallback still contains the visible cards without calculated answers", () => {
  const result = answer({ id: 1, kind: "table", method: "still", description: { block: block("8c8s", "6h", "p3c2d") } }) as {
    svg: string;
    words: string;
  };
  expect(result.words).toContain("8c 3c");
  expect(result.svg).not.toMatch(/(Player|Hand [12]) · (16|11|10)/);
  expect(result.words).not.toMatch(/11|16/);
});
test("a graded table tells no total and no result, however little room it has", () => {
  for (const [player, moves] of [["8c8s", "pTd9h s s / Ts 9c"], ["8c8s", "pAd3h"], ["8c8s", "pTd9h hKd s"], ["AsAc", "p6sTc / Td 2c"], ["As6c", ""], ["AsTc", ""], ["As6c", "r"]] as const) {
    const t = table(block(player, "6h", moves));
    for (const width of [260, 300, 340, 400, 480]) {
      const { svg } = cardsOnly(t, t.frames.length - 1, false, width);
      const said = [...svg.matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]!);
      expect(said.filter((text) => /Soft|Bust|Win|Loss|Push|Surrender$|Blackjack|·.*\d/.test(text) && text !== "Surrender"), `${moves} at ${width}`).toEqual([]);
      expect(said.some((text) => /^(Player|Hand 1)$/.test(text))).toBe(true);
      // Nor by the color of a plate, or in the names of its parts.
      expect(svg).not.toMatch(/#f3eee1|<path[^>]*fill="#f0c66f"|data-k="(single|split[01]|dealer)x/);
    }
  }
});
