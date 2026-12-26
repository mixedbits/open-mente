import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { cardsFor, judge, say, SPOTS, spotOf } from "./coach.ts";
import { advice, betAt, PLAYS, said, type How } from "./levels.ts";
import { practice, restore } from "./practice.ts";
import { actions, total, type Frame } from "./rules.ts";
import { returns, strategy } from "./strategy.ts";
import { table } from "./table.ts";

const RANKS = Array.from("A23456789TJQK");
const at = (cards: string[], up: string, isSplit = false): Frame => {
  const hand = { cards: cards.map((r, i) => r + "cdsh"[i % 4]), bet: 10, done: false, surrendered: false };
  return { dealer: [up + "h"], hands: isSplit ? [hand, { ...hand, cards: ["2c", "3c"], done: true }] : [hand], action: "" };
};
const frameOf = (spot: string) => {
  const { player, dealer } = cardsFor(spot, () => 0)!;
  return at(player, dealer);
};
const simple: How = { level: "simple", running: 0, decks: 6 };
const counted = (count: number): How => ({ level: "count", running: count, decks: 1 });

test("the simple rules cover every hand, and give away under half a bet in a hundred", () => {
  const known = new Map<string, number>();
  /** What the rules give away from here to the end of the hand. */
  const lost = (cards: string[], up: string, isSplit = false): number => {
    if (total(cards).value >= 21) return 0;
    const f = at(cards, up, isSplit);
    const key = spotOf(f) + isSplit;
    if (known.has(key)) return known.get(key)!;
    const { move } = said(f, simple)!;
    const all = returns(f);
    const next = (of: (rank: string) => number) => RANKS.reduce((sum, rank) => sum + of(rank), 0) / 13;
    const cost =
      all.find((each) => each.action === strategy(f)[0])!.value - all.find((each) => each.action === move)!.value +
      (move === "hit" ? next((rank) => lost([...cards, rank], up, isSplit)) : move === "split" && cards[0] !== "A" ? 2 * next((rank) => lost([cards[0]!, rank], up, true)) : 0);
    known.set(key, cost);
    return cost;
  };
  let sum = 0;
  for (const up of RANKS) for (const a of RANKS) for (const b of RANKS) sum += lost([a, b], up) * (up === "A" ? 9 / 13 : "TJQK".includes(up) ? 12 / 13 : 1);
  expect((100 * sum) / 13 ** 3).toBeGreaterThan(0.4);
  expect((100 * sum) / 13 ** 3).toBeLessThan(0.5);
});
test("each published index is where the plugin's own sums change the move, within one", () => {
  for (const { spot, above, below, from } of PLAYS) {
    const worth = (count: number, move: string) => returns(frameOf(spot), count).find((each) => each.action === move)!.value;
    expect(worth(from + 1, above), spot).toBeGreaterThan(worth(from + 1, below));
    expect(worth(from - 1, above), spot).toBeLessThan(worth(from - 1, below));
    expect(said(frameOf(spot), counted(from + 0.1))!.move, spot).toBe(above);
    expect(said(frameOf(spot), counted(from - 0.1))!.move, spot).toBe(below);
    // With nothing counted it is basic strategy.
    expect(advice(frameOf(spot), counted(0))[0]!.action, spot).toBe(strategy(frameOf(spot))[0]);
  }
});
test("a move is judged by what the learner goes by", () => {
  const twelve = at(["T", "2"], "3");
  expect(judge(twelve, "stand").isRight).toBe(false);
  expect(judge(twelve, "stand", counted(2)).isRight).toBe(true);
  expect(say(judge(twelve, "hit", { level: "count", running: 9, decks: 4 }), 10)).toMatch(/^By the count: stand\. The true count \+2\.3 \(running \+9, 4 decks left\): stand from \+2, else hit\. Hitting costs /);
  expect(say(judge(twelve, "stand", simple), 10)).toMatch(/^Right\. With 12 to 16, stand against 2 to 6 .* Later, basic strategy says hit here\. From a 3 /);
  expect(judge(twelve, "hit", simple).isRight).toBe(true);
  expect(said(at(["T", "6"], "T"), counted(5))!.move).toBe("stand");
  expect(said(at(["T", "4", "2"], "T"), counted(5))!.move).toBe("stand");
  expect(said(at(["5", "5"], "T"), counted(5))!.move).toBe("double");
  // Doubled at any count, as the chart has it.
  expect(advice(at(["7", "2"], "2"), counted(-5))[0]!.action).toBe("double");
  expect(said(at(["7", "7"], "6"), counted(4))).toBeUndefined();
  // At zero the words agree with the move.
  expect(said(at(["T", "2"], "4"), counted(0))).toMatchObject({ move: "stand", why: expect.stringContaining("stand from 0") });
  expect(said(at(["T", "4", "2"], "T"), counted(0))).toMatchObject({ move: "hit", why: expect.stringContaining("stand above 0") });
});
test("what is said agrees with the bars, whatever the count", () => {
  for (const spot of SPOTS) for (let running = -6; running <= 6; running++) {
    const f = frameOf(spot), how = counted(running);
    const [first, ...others] = advice(f, how);
    const { why } = judge(f, first!.action, how);
    if (!said(f, how)) expect(why.includes("comes to more"), `${spot} at ${running}`).toBe(others.some((each) => each.value > first!.value + 1e-9));
  }
  // By the simple rules the bars begin with basic strategy, which never surrenders.
  const { game } = practice({ action: "branch", block: "kind: blackjack.table\ndealer: Th\nplayer: Tc6s" });
  expect(practice({ action: "hit", state: { ...game, level: "simple" } }).worth![0]!.action).toBe("hit");
});
test("the bet goes up with the count, and is spoken of when it matters", () => {
  expect([-3, 0, 1.9, 2, 3.5, 4, 9].map(betAt)).toEqual([10, 10, 10, 25, 50, 100, 100]);
  const { game } = practice({ action: "branch", block: "kind: blackjack.table\ndealer: 6d\nplayer: 8h8s" });
  const played = practice({ action: "stand", state: { ...game, level: "count", prior: 40 } });
  expect(practice({ action: "next", state: played.game }).betSaid).toMatch(/^The true count \+\d.* calls for a bet of 100, and you bet 10\.$/);
  expect(practice({ action: "next", state: { ...played.game, prior: -9 } }).betSaid).toBeUndefined();
});
test("practice by the count deals hands it decides, with a count near where they change", () => {
  let { game } = practice({ action: "deal" });
  while (actions(table(game.block).frames.at(-1)!).length) ({ game } = practice({ action: "stand", state: game }));
  ({ game } = practice({ action: "level", value: "count", state: game }));
  ({ game } = practice({ action: "drill", state: game }));
  const moves = new Set<string>();
  for (let n = 0; n < 120; n++) {
    game = restore(JSON.parse(JSON.stringify(game)));
    const frame = table(game.block).frames.at(-1)!;
    if (!actions(frame).length) { ({ game } = practice({ action: "next", state: game })); continue; }
    const { running, decks } = practice({ action: "resume", state: game });
    const play = PLAYS.find((each) => each.spot === spotOf(frame));
    if (play && game.shoe.length % 26 === 0) expect(Math.abs(running / decks - play.from)).toBeLessThan(2.5);
    const best = advice(frame, { level: "count", running, decks })[0]!.action;
    moves.add(best);
    const reply = practice({ action: best, state: game });
    expect(reply.isRight).toBe(true);
    ({ game } = reply);
  }
  expect(moves.size).toBeGreaterThan(2);
  expect(() => restore({ ...game, level: "psychic" })).toThrow();
  expect(practice({ action: "level", state: game }).game).not.toHaveProperty("level");
});
test("a play missed by the count is dealt again with a count near where it changes, and a count made up ends with the practice", () => {
  const { game } = practice({ action: "deal" });
  for (const [spot, from] of [["hard 12+ v 2", 3], ["5,5 v T", 4], ["hard 16 v 9", 5]] as const) {
    let met = 0;
    for (let n = 0; n < 60; n++) {
      const drilled = practice({ action: "next", state: { ...game, block: "kind: blackjack.table\ndealer: 6d\nplayer: ThTs\nmoves: s / Tc 9c", drill: true, level: "count", shoe: [], prior: 0, record: { right: 0, decided: 1, owed: { [spot]: 2 } } } });
      if (spotOf(table(drilled.game.block).frames.at(-1)!) !== spot) continue;
      met++;
      expect(Math.abs(drilled.running / drilled.decks - from)).toBeLessThan(2.5);
      const after = practice({ action: "drill", state: restore(drilled.game) }).game;
      expect(after).toMatchObject({ drill: false, prior: 0 });
      expect(after).not.toHaveProperty("isMadeUp");
    }
    expect(met).toBeGreaterThan(10);
  }
});
test("a model is told of a level only when the learner plays by it, in few words", async () => {
  const text = (level: string) => "Blackjack[kind: blackjack.table|dealer: 3d|player: Th2s]" + level;
  const facts = async (level: string) => (await answer({ method: "facts", text: text(level), place: "chat" } as never)) as Record<string, unknown>;
  const plain = await facts("");
  expect(Object.keys(plain)).toEqual(["dealer", "hands", "basicStrategy", "why", "worth", "hiLo"]);
  expect((await facts(" Level[count 9 4]"))["byCount"]).toMatch(/^stand\. The true count \+2\.3/);
  expect((await facts(" Level[simple 9 4]"))["simpleRule"]).toMatch(/^stand\. With 12 to 16/);
  expect(JSON.stringify(await facts(" Level[count 9 4]")).length - JSON.stringify(plain).length).toBeLessThan(130);
  const all = await answer({ method: "tool", name: "strategies", args: {} } as never);
  expect(JSON.stringify(all).length).toBeLessThan(1500);
});
