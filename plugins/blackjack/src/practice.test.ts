import { test, expect } from "vitest";
import { answer } from "./answer.ts";
import { DECKS, practice, restore } from "./practice.ts";
import { actions, net, total } from "./rules.ts";
import { returns, strategy } from "./strategy.ts";
import { table } from "./table.ts";
const block = "kind: blackjack.table\ndealer: 6d\nplayer: 8h8s";
test("branch uses the visible position and resumes mid-split", () => {
  const { game } = practice({ action: "branch", block });
  expect(game.shoe.length).toBe(309);
  const split = practice({ action: "split", state: game });
  const saved = JSON.parse(JSON.stringify(split.game));
  expect(restore(saved)).toEqual(split.game);
  expect(practice({ action: "resume", state: saved })).toMatchObject({ game: split.game, running: split.running });
  expect(practice({ action: "stand", state: saved })).toEqual(practice({ action: "stand", state: split.game }));
  expect(game.block).not.toContain("moves:");
});
test("hints never consume cards or change the reserved hole card", () => {
  const { game } = practice({ action: "branch", block });
  const help = practice({ state: game, action: "hints" });
  expect(help.hint).toMatch(/^split\. 16 is the worst/);
  expect(help.game.shoe).toEqual(game.shoe);
  const finish = practice({ state: help.game, action: "stand" });
  expect(table(finish.game.block).frames.at(-1)!.dealer[1]).toBe(game.shoe[0]);
  expect(practice({ state: finish.game, action: "next" }).game.prior).toBe(finish.running);
});
test("play through shuffle points without losing or duplicating cards", () => {
  let { game } = practice({ action: "deal" });
  for (let n = 0; n < 90; n++) {
    const frame = table(game.block).frames.at(-1)!;
    const action = actions(frame).length ? "stand" : "next";
    if (action === "next") expect(frame.hands.every((h) => net(frame, h) !== null)).toBe(true);
    game = practice({ action, state: game }).game;
    expect(restore(game)).toEqual(game);
  }
});
test("reject injected actions, corrupt cards and an impossible shoe", () => {
  const { game } = practice({ action: "branch", block });
  for (const action of ["__proto__", "next", "dTs"]) expect(() => practice({ action, state: game })).toThrow();
  for (const shoe of [["<img>"], Array(50).fill("Ah"), [], [...game.shoe, "Ac"]])
    expect(() => restore({ ...game, shoe })).toThrow();
});
test("late split after a long first hand remains resumable", () => {
  const state = {
    block:
      "kind: blackjack.table\ndealer: 6s\nplayer: 2s2d\nmoves: pAs3d hAs hAs hAs hAs hAs hAd hAd h2c hAd hAd hAd hAd hAh hAh hAh hAh",
    shoe: Array.from({ length: 31 }, (_, i) => 3 + Math.floor(i / 6) + "h"),
    hints: false,
    prior: 0,
    bet: 10,
    won: 0,
    drill: false,
    record: { right: 0, decided: 0, owed: {} },
  };
  expect(restore(state)).toEqual(state);
  expect(practice({ state, action: "stand" }).game.block).toMatch(/ s$/);
});

test("chips, the bet and the record go on from hand to hand and from table to table", () => {
  let { game } = practice({ action: "branch", block });
  ({ game } = practice({ action: "bet", value: 50, state: game }));
  expect(game.block).toContain("bet: 10");
  const played = practice({ action: "stand", state: game });
  expect(played).toMatchObject({ isRight: false, game: { record: { right: 0, decided: 1, owed: { "8,8 v 6": 2 } } } });
  expect(Math.abs(played.game.won)).toBe(10);
  const next = practice({ action: "next", state: played.game }).game;
  expect(next.block).toContain("bet: 50");
  const other = practice({ action: "branch", block, from: next }).game;
  expect(other).toMatchObject({ won: next.won, record: next.record, bet: 50 });
  expect(practice({ action: "deal", from: next }).game.record).toEqual(next.record);
  expect(practice({ action: "deal", from: { shoe: "junk" } }).game.record.decided).toBe(0);
  for (const bad of [{ bet: 7 }, { won: NaN }, { record: { right: 2, decided: 1, owed: {} } }, { record: { right: 0, decided: 1, owed: { "<b>": 2 } } }])
    expect(() => restore({ ...next, ...bad })).toThrow();
});
test("help isn't counted for the learner, and a hand missed is dealt again until it is right twice", () => {
  const start = practice({ action: "branch", block }).game;
  expect(practice({ action: "split", state: start, asked: true }).game.record).toMatchObject({ right: 0, decided: 0 });
  let game = practice({ action: "drill", state: practice({ action: "stand", state: start }).game }).game;
  let met = 0;
  for (let n = 0; n < 200 && game.record.owed["8,8 v 6"]; n++) {
    const frame = table(game.block).frames.at(-1)!;
    if (!actions(frame).length) { game = practice({ action: "next", state: game }).game; continue; }
    if (/dealer: 6.\nplayer: 8.8.$/.test(game.block)) met++;
    game = practice({ action: strategy(frame)[0]!, state: game }).game;
  }
  expect(game.record.owed["8,8 v 6"]).toBeUndefined();
  expect(met).toBe(2);
});
test("thousands of hands, played every way there is, keep every card and never go on against a blackjack", () => {
  let { game } = practice({ action: "deal" });
  for (let n = 0; n < 1500; n++) {
    const frame = table(game.block).frames.at(-1)!;
    const allowed = actions(frame);
    if (allowed.length) expect(total([frame.dealer[0]!, game.shoe[0]!]).value).not.toBe(21);
    game = restore(practice({ action: allowed.length ? allowed[(n * 7) % allowed.length]! : n % 50 ? "next" : "drill", state: game }).game);
  }
});
test("a hint read and put away is still help, and an older table takes up what was learned since", () => {
  const start = practice({ action: "branch", block }).game;
  const read = practice({ action: "hints", state: practice({ action: "hints", state: start }).game }).game;
  expect(read).toMatchObject({ hints: false, told: true });
  const played = practice({ action: "split", state: restore(JSON.parse(JSON.stringify(read))) }).game;
  expect(played.record.decided).toBe(0);
  expect(played.told).toBeUndefined();
  const since = { ...start, won: 70, record: { right: 5, decided: 9, owed: { "hard 16+ v T": 1 } } };
  expect(practice({ action: "resume", state: start, from: since }).game).toMatchObject({ block: start.block, won: 70, record: since.record });
  expect(practice({ action: "resume", state: since, from: start }).game.record).toEqual(since.record);
});
test("a table begun anew has no score, keeps what was chosen, and isn't undone by an older one", () => {
  const old = { ...practice({ action: "deal" }).game, won: -60, bet: 25, level: "simple" as const, past: ["a hand"], record: { right: 11, decided: 12, owed: { "hard 16 v T": 2 } } };
  const reply = practice({ action: "reset", state: old });
  expect(reply).toMatchObject({ isNewShoe: true, game: { bet: 25, level: "simple", record: { right: 0, decided: 0, owed: {} }, resets: 1 } });
  expect(reply.game.won).toBeOneOf([0, 37.5, -25]); // A blackjack ends the hand as it is dealt.
  const saved = restore(JSON.parse(JSON.stringify(reply.game)));
  const opened = practice({ action: "resume", state: old, from: saved }).game;
  expect(opened).toMatchObject({ block: old.block, won: saved.won, record: saved.record, resets: 1 });
  expect(opened.past).toEqual(saved.past);
  expect(practice({ action: "resume", state: saved, from: old }).game.record.decided).toBe(0);
  expect(() => restore({ ...saved, resets: "1" })).toThrow();
});
test("what a better move than the strategy's gains is in the average once", () => {
  const start = practice({ action: "branch", block: "kind: blackjack.table\ndealer: Ah\nplayer: Ac2s\nbet: 100" }).game;
  // The next card is a five, then a two. The first in the shoe is the dealer's.
  const next = (shoe: string[], rank: string) => shoe.push(...shoe.splice(shoe.findIndex((card, i) => i > 0 && card[0] === rank), 1));
  next(start.shoe, "5");
  const drawn = practice({ action: "hit", state: start }).game;
  next(drawn.shoe, "2");
  expect(practice({ action: "hit", state: drawn }).game.playing!.average).toBe(drawn.playing!.average);
});
test.each(DECKS)("a shoe of %i decks: whole, played down, kept, drilled and counted", (decks) => {
  const start = practice({ action: "deal" }).game;
  let game = practice({ action: "decks", value: decks, state: start }).game;
  // The hand on the table goes on with the shoe it came from.
  expect(game.shoe).toEqual(start.shoe);
  let shoes = 0;
  for (let n = 0; n < 500; n++) {
    game = restore(JSON.parse(JSON.stringify(game)));
    const frame = table(game.block).frames.at(-1)!;
    const allowed = actions(frame);
    const wasDrill = game.drill;
    const reply = practice({ action: allowed.length ? allowed[(n * 7) % allowed.length]! : n % 40 === 39 ? "drill" : "next", state: game });
    if (!allowed.length && reply.isNewShoe) {
      shoes++;
      // Nothing is out but this hand: every card is there as often as there are decks.
      const out = table(reply.game.block).frames.at(-1)!;
      const all = [...reply.game.shoe, ...out.dealer, ...out.hands.flatMap((h) => h.cards)];
      expect(all).toHaveLength(52 * decks);
      expect(new Set(all).size).toBe(52);
      for (const card of ["Ah", "Tc", "2d"]) expect(all.filter((each) => each === card)).toHaveLength(decks);
      if (!reply.game.drill && !wasDrill) expect(reply.game.prior).toBe(0);
    }
    game = reply.game;
  }
  expect(shoes).toBeGreaterThan(decks === 8 ? 0 : 1);
  // By the count, practice is dealt from the middle of a shoe this large.
  let counted = practice({ action: "level", value: "count", state: { ...game, drill: true } }).game;
  for (let n = 0; n < 150; n++) {
    const over = !actions(table(counted.block).frames.at(-1)!).length;
    const reply = practice({ action: over ? "next" : "stand", state: restore(JSON.parse(JSON.stringify(counted))) });
    expect(reply.decks).toBeLessThanOrEqual(decks);
    counted = reply.game;
  }
});
test("the decks chosen are for the next hand, and go by the averages, the tutor and a lesson's hand", () => {
  const { game } = practice({ action: "branch", block: "kind: blackjack.table\ndealer: 6d\nplayer: Tc6s" });
  const chosen = practice({ action: "decks", value: 1, state: game }).game;
  expect(chosen).toMatchObject({ decks: 1, block: game.block });
  expect(chosen).not.toHaveProperty("size");
  const next = practice({ action: "next", state: practice({ action: "stand", state: chosen }).game });
  expect(next).toMatchObject({ isNewShoe: true, game: { size: 1, decks: 1 } });
  expect(practice({ action: "decks", value: 6, state: next.game }).game).not.toHaveProperty("decks");
  const frame = table(game.block).frames[0]!;
  const stand = (size?: number) => returns(frame, 0, size).find((each) => each.action === "stand")!.value;
  expect(stand(6)).toBe(stand());
  expect(stand(1)).not.toBe(stand(6));
  // Two of one card in a lesson's hand don't fit one deck.
  const twin = practice({ action: "branch", block: "kind: blackjack.table\ndealer: 6d\nplayer: 8h8h", from: chosen }).game;
  expect(twin).toMatchObject({ size: 2, decks: 1 });
  expect(restore(twin)).toEqual(twin);
  const text = "Blackjack[" + game.block.replaceAll("\n", "|") + "]";
  expect(answer({ id: 1, method: "facts", place: "tutor", subject: "Blackjack", text: text + " Shoe[2]" })).toMatchObject({ decksInShoe: 2 });
  expect(answer({ id: 1, method: "facts", place: "tutor", subject: "Blackjack", text })).not.toHaveProperty("decksInShoe");
  for (const bad of [{ size: 3 }, { decks: 0 }, { decks: "1" }, { size: 1 }]) expect(() => restore({ ...game, ...bad })).toThrow();
  expect(() => practice({ action: "decks", value: 3, state: game })).toThrow();
});
test("a new shoe is said to be new, and one left by a drill isn't gone on with", () => {
  let reply = practice({ action: "deal" });
  expect(reply.isNewShoe).toBe(true);
  while (actions(table(reply.game.block).frames.at(-1)!).length) reply = practice({ action: "stand", state: reply.game });
  expect(practice({ action: "next", state: reply.game }).isNewShoe).toBe(false);
  reply = practice({ action: "drill", state: reply.game });
  while (actions(table(reply.game.block).frames.at(-1)!).length) reply = practice({ action: "stand", state: reply.game });
  expect(practice({ action: "drill", state: reply.game })).toMatchObject({ isNewShoe: true, game: { drill: false, prior: 0 } });
});
test("each hand finished is told as what best play gives, what was given away and luck, which add up", () => {
  let { game } = practice({ action: "branch", block: "kind: blackjack.table\ndealer: Th\nplayer: Tc6s\nbet: 50" });
  game = practice({ action: "stand", state: game }).game;
  expect(game.playing).toBeUndefined();
  expect(game.past).toEqual([expect.stringMatching(/^hard 16 v T, bet 50, net -?50: average -26\.9, given away 0\.1 \(stand for hit\), luck -?[\d.]+$/)]);
  let decisions = 0;
  for (let n = 0; n < 400; n++) {
    const frame = table(game.block).frames.at(-1)!;
    const allowed = actions(frame);
    if (!allowed.length) {
      const [, net_, average, gave, luck] = /net (\S+): average (\S+), given away ([\d.]+).*, luck (\S+)$/.exec(game.past!.at(-1)!) ?? [];
      const won = frame.hands.reduce((sum, hand) => sum + net(frame, hand)!, 0);
      if (net_) expect(Number(average) - Number(gave) + Number(luck)).toBeCloseTo(won, 5);
      else expect(game.past!.at(-1)).toBe("nothing to decide, bet " + frame.hands[0]!.bet + ", net " + won);
      expect(game.past!.length).toBeLessThanOrEqual(4);
    } else decisions++;
    game = restore(JSON.parse(JSON.stringify(practice({ action: allowed.length ? allowed[(n * 5) % allowed.length]! : "next", state: game }).game)));
  }
  expect(decisions).toBeGreaterThan(100);
  for (const bad of [{ past: [1] }, { past: "x" }, { past: Array(5).fill("x") }, { past: ["x".repeat(201)] }, { playing: {} }, { playing: null }]) expect(() => restore({ ...game, ...bad })).toThrow();
});
test("a hand is told with what it was judged by, its first bet and what was done with it", () => {
  const start = (rows: string, level?: string) => {
    const { game } = practice({ action: "branch", block: "kind: blackjack.table\n" + rows });
    return level ? practice({ action: "level", value: level, state: game }).game : game;
  };
  const last = (state: unknown, ...moves: string[]) => {
    for (const action of moves) state = practice({ action, state }).game;
    return (state as { past: string[] }).past.at(-1);
  };
  expect(last(start("dealer: 6d\nplayer: 5s6c"), "double")).toMatch(/^hard 11 v 6, bet 10, doubled, net -?\d+: average 6\.\d, given away 0, luck/);
  // Nines are split only by one who knows more than the five rules, and that is no luck.
  const nines = start("dealer: 6d\nplayer: 9s9c", "simple");
  expect(last(nines, "stand")).toMatch(/average 2\.8 by the simple rules, given away 0,/);
  expect(practice({ action: "split", state: nines }).game.playing!.average).toBeCloseTo(4.5, 0);
  expect(last(start("dealer: Th\nplayer: Tc6s", "count"), "surrender")).toMatch(/ by the count, given away 0, next to nothing \(surrender for (hit|stand)\), luck 0$/);
  // The other hand's result isn't luck of this one's.
  expect(last(start("dealer: 6d\nplayer: 8h8s\nmoves: p3sKh s"), "stand")).toMatch(/^hard 18 v 6, bet 10, split, net -?\d+: taken up after a split, given away 0$/);
});
test("only the learner's own moves are held against a hand played on from a lesson", () => {
  // The lesson's hit on 12 against a 4 isn't theirs.
  const { game } = practice({ action: "branch", block: "kind: blackjack.table\ndealer: 4h\nplayer: Tc2s\nmoves: h7d" });
  expect(practice({ action: "stand", state: game }).game.past![0]).toMatch(/^hard 19 drawn to v 4, bet 10, .*given away 0, luck/);
});
