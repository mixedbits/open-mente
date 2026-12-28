import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { codeOf, rowsOf } from "./code.ts";
import { deck } from "./equity.ts";
import { multiCoach, multiDecide, multiKnown, multiNames, multiState, multiTable, multiView, type MultiDeal, type MultiSeat } from "./multi.ts";
import { opponentAction, practice, restore, seen, type Session } from "./practice.ts";
import { readTable } from "./table.ts";

type Reply = NonNullable<Awaited<ReturnType<typeof practice>>>;
const ask = (data: object) => answer({ id: 1, method: "ask", kind: "table", data: data as never }) as Reply | null;

const cards = "As Kd 7c 2h Qs Js 3d 4c Ts 9h 5d".split(" ");
const deal = (log: string[] = [], more: Partial<MultiDeal> = {}): MultiDeal => ({
  game: "holdem",
  isButton: true,
  players: 3,
  button: 0,
  cards,
  log,
  ...more,
});
const session = (d: MultiDeal, more: Partial<Session> = {}): Session => ({
  deal: d,
  game: "holdem",
  players: 3,
  session: "s1",
  dealt: 1,
  won: 0,
  hands: 0,
  past: [],
  decisions: [],
  ...more,
});
const threeDeal = (button: MultiSeat, log: string[] = [], more: Partial<MultiDeal> = {}) =>
  deal(log, { button, isButton: button === 0, ...more });

test("three-handed Hold'em posts small and big blinds clockwise, and the button acts first before the flop", () => {
  for (const button of [0, 1, 2] as const) {
    const start = threeDeal(button);
    const info = multiState(start)!;
    expect(info.pot).toBe(3);
    expect(info.toAct).toBe(button);
    // Draft order is the button, then the small blind, then the big blind.
    expect(info.draft.seats.map((seat) => seat.name)).toEqual(
      ["You", "Opp1", "Opp2"].slice(button).concat(["You", "Opp1", "Opp2"].slice(0, button)),
    );
    // Stacks in draft order: button, small blind, big blind.
    expect(info.res.stacks).toEqual([200, 199, 198]);
    expect(info.draft.seats[0]!.name).toBe(["You", "Opp1", "Opp2"][button]);

    // Everyone calls or checks to the flop; the small blind opens after it.
    const flop = multiState(threeDeal(button, ["c", "c", "k"]))!;
    expect(flop.street).toBe(1);
    expect(flop.pot).toBe(6);
    expect(flop.board).toEqual(["3d", "4c", "Ts"]);
    expect(flop.toAct).toBe(((button + 1) % 3) as MultiSeat);
  }
});

test("an all-in three-handed hand pays the pot to its best hand and replays", () => {
  const cardsNow = "As Ad Ks Kd Qs Qd 2c 7h 9d 3c 4h".split(" ");
  const hand = deal(["r200", "c", "c"], { cards: cardsNow });
  const info = multiState(hand)!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(400);
  expect(info.res.stacks).toEqual([600, 0, 0]);
  const table = multiTable(hand, info)!;
  const read = readTable(table.block);
  if (read.drill) throw Error();
  expect(read.hand.frames).toHaveLength(table.steps);
  expect(read.hand.frames.at(-1)!.pot).toBe(0);
  expect(read.hand.frames.at(-1)!.seats.map((seat) => seat.stack)).toEqual([600, 0, 0]);
  expect(table.block).toMatch(/street show "You:w600"/);
  expect(table.block).toMatch(/deal="[^"]*Opp1:KsKd[^"]*Opp2:QsQd/);
  expect(codeOf(table.block).startsWith("holdem3;")).toBe(true);
});

test("a short all-in builds a main pot and a side pot with the button wrapped, and each is paid to its best hand", () => {
  // Equal starting stacks cannot make side pots: every live all-in player has put in the same total.
  // Opp2 is the button (draft seat 0); You (seat 1) are the short small blind, Opp1 (seat 2) the big blind.
  const sideCards = "As Ad Ks Kd Qs Qd 2c 7h 9d 3c 4h".split(" ");
  const hand = deal(["c", "r50", "c", "c", "r100", "c", "k", "k", "k", "k"], { cards: sideCards, button: 2, isButton: false });
  const info = multiState(hand, [50, 200, 300])!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(100);
  expect(info.res.stacks).toEqual([150, 150, 250]);
  expect(info.res.awards).toEqual([[1, "w150"], [2, "w200"]]);
  expect(multiKnown(info).winners).toEqual([
    { name: "You", chips: 150 },
    { name: "Opp1", chips: 200 },
  ]);
  const table = multiTable(hand, info)!;
  const read = readTable(table.block);
  if (read.drill) throw Error();
  expect(read.hand.frames).toHaveLength(table.steps);
  expect(read.hand.frames.at(-1)!.pot).toBe(0);
  expect(read.hand.frames.at(-1)!.seats.map((seat) => [seat.id, seat.stack])).toEqual([
    ["Opp2", 150],
    ["You", 150],
    ["Opp1", 250],
  ]);
  expect(table.block).toMatch(/street show "You:w150 Opp1:w200"/);
  expect(table.block).toMatch(/deal="Opp2:QsQd Opp1:KsKd"/);
  expect(codeOf(table.block).startsWith("holdem3;")).toBe(true);
});

test("an unshown opponent's cards and cards still to come stay out of the table, words and code", () => {
  const logs = [[], ["c", "c", "k", "k", "k"], ["r6", "c", "c", "k", "k"], ["r6", "c", "f", "k"], ["r6", "f", "f"]];
  for (const log of logs) {
    const shown = seen(session(threeDeal(0, log)));
    const known = new Set([
      ...cards.slice(0, 2),
      ...multiState(threeDeal(0, log))!.board,
      ...(log.join() === "r6,f,f" ? [] : []),
    ]);
    for (const card of cards.slice(2)) {
      if (known.has(card)) continue;
      expect((shown.block + shown.words).replace(/hand: [^|\s]+/g, ""), card).not.toMatch(new RegExp(`${card}(?![a-z])`));
    }
    const rest = deck.filter((card) => !known.has(card)).reverse();
    const swapped = cards.map((card) => (known.has(card) ? card : rest.pop()!));
    expect(swapped).not.toEqual(cards);
    expect(seen(session(threeDeal(0, log, { cards: swapped })))).toEqual(shown);
  }
  // A showdown shows only the hands that reached it.
  const shownDown = seen(session(threeDeal(0, ["r6", "c", "c", "k", "k", "k", "k", "k", "k", "k", "k", "k"])));
  expect(shownDown.block).toContain("Opp1:7c2h");
  expect(shownDown.block).toContain("Opp2:QsJs");
  expect(shownDown.words).toContain("Opp1 showed 7c 2h");
  expect(shownDown.words).toContain("Opp2 showed Qs Js");
});

test("a two-way split names each share of the pot and then the learner's profit", () => {
  // A royal flush on the board; Opp2 folds to the flop bet, then You and Opp1 split 10 chips.
  const splitCards = "2c 3d 4c 5d 7h 8h As Ks Qs Js Ts".split(" ");
  const splitDeal = threeDeal(0, ["c", "c", "k", "r2", "f", "c", "k", "k", "k", "k"], { cards: splitCards });
  const info = multiState(splitDeal)!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(1);
  expect(info.res.awards).toEqual([[1, "w5"], [0, "w5"]]);
  const shown = seen(session(splitDeal));
  expect(shown.result).toContain("You take 5 chips from the pot, Opp1 takes 5 chips from the pot.");
  expect(shown.result.endsWith("That leaves you 1 chip ahead.")).toBe(true);
  expect(shown.result).not.toMatch(/You win 5 chips/);
  expect(shown.words).toContain(shown.result);
});

test("both opponents decide from their own cards and the public table only, and their moves are legal", () => {
  // Opp1 is the button and acts first; swapping the other two hands and the board changes neither view nor move.
  const fixed = "As Ad Ks Kd Qs Js 2c 7h 9d 3c 4h".split(" ");
  const swapped = "Qs Js Ks Kd As Ad 2c 7h 9d 3c 4h".split(" ");
  const viewOf = (cardsNow: string[]) => {
    const info = multiState(threeDeal(1, [], { cards: cardsNow }))!;
    return multiView(info, info.toAct!)!;
  };
  const a = viewOf(fixed);
  const b = viewOf(swapped);
  expect(a.seat).toBe(1);
  expect(b.seat).toBe(1);
  expect(a).toEqual(b);
  const rolls = () => {
    const list = [0.1, 0.65, 0.42, 0.91, 0.3, 0.77, 0.55, 0.2];
    let i = 0;
    return () => list[i++ % list.length]!;
  };
  expect(multiDecide(a, rolls())).toBe(multiDecide(b, rolls()));
  // After the learner calls, both opponents take a legal turn before it comes back.
  const reply = ask({ action: "c", state: session(threeDeal(0)) })!;
  expect(reply).not.toBeNull();
  const info = multiState(reply.game.deal as MultiDeal)!;
  expect(info.actions.filter((action) => action.logical === 1).length).toBeGreaterThan(0);
  expect(info.actions.filter((action) => action.logical === 2).length).toBeGreaterThan(0);
  for (const action of info.actions) expect(action.move).toMatch(/^(?:[fk]|c|r[1-9]\d{0,8})$/);
  // Every opponent decision in that hand gets a legal choice from multiDecide itself, whatever it rolls.
  const dealNow = reply.game.deal as MultiDeal;
  let decided = 0;
  for (const [at, action] of info.actions.entries()) {
    if (action.logical === 0) continue;
    const before = multiState({ ...dealNow, log: dealNow.log.slice(0, at) })!;
    expect(before.toAct, `before action ${at}`).toBe(action.logical);
    const view = multiView(before, action.logical)!;
    expect(view, `view for ${action.logical} at ${at}`).toBeDefined();
    for (const list of [
      [0.1, 0.65, 0.42, 0.91],
      [0.9, 0.2, 0.77, 0.3],
    ]) {
      let i = 0;
      const move = multiDecide(view, () => list[i++ % list.length]!);
      const next = before.res.next;
      if (next.does !== "move") throw Error();
      if (move === "f") expect(next.call, `f at ${at}`).toBeGreaterThan(0);
      else if (move === "k") expect(next.call, `k at ${at}`).toBe(0);
      else if (move === "c") expect(next.call, `c at ${at}`).toBeGreaterThan(0);
      else {
        expect(move, `move at ${at}`).toMatch(/^r[1-9]\d{0,8}$/);
        expect(next.raise, `raise at ${at}`).toBeDefined();
        expect(Number(move.slice(1))).toBeGreaterThanOrEqual(next.raise!.min);
        expect(Number(move.slice(1))).toBeLessThanOrEqual(next.raise!.max);
      }
      expect(multiState({ ...before.deal, log: [...before.deal.log, move] }), `${move} at ${at}`).toBeDefined();
    }
    decided++;
  }
  expect(decided).toBeGreaterThanOrEqual(2);
});

test("opponentAction refuses an impossible move instead of turning it into a call or check", () => {
  const facing = multiState(threeDeal(0, ["c"]))!;
  expect(opponentAction(facing, "f")).toBe("f");
  expect(opponentAction(facing, "c")).toBe("c");
  expect(opponentAction(facing, "r6")).toBe("r6");
  expect(opponentAction(facing, "b6")).toBe("r6");
  for (const bad of ["k", "r1", "r201", "r999999", "b1"]) expect(() => opponentAction(facing, bad), bad).toThrow();
  const open = multiState(threeDeal(0, ["c", "c"]))!;
  expect(opponentAction(open, "k")).toBe("k");
  expect(opponentAction(open, "r4")).toBe("r4");
  for (const bad of ["f", "c", "r1", "r201", "r999999"]) expect(() => opponentAction(open, bad), bad).toThrow();
});

test("the coach's words give the price and share against the field, never hidden cards or a best move", () => {
  const info = multiState(threeDeal(0))!;
  const { said, short } = multiCoach(info, "c");
  expect(said).toMatch(/^Pot odds: 2 to win 3, so a call needs 40%\. Your share was about \d+% against 2 opponents/);
  expect(said).not.toMatch(/best|should|7c|2h|Qs|Js/);
  expect(short).toMatch(/^pre: c, share \d+%, call 2 needs 40%\./);
  expect(seen(session(threeDeal(0), { said })).words).not.toMatch(/7c|2h|Qs|Js/);
});

test("multiway tutor words keep whole codes and leave out the oldest past hand first", () => {
  const start = session(threeDeal(0));
  const code = codeOf(seen(start).block);
  const past = Array.from({ length: 4 }, (_, i) => `${i} ${"x".repeat(230)} hand: ${code}${";".padEnd(300, "a")}!`);
  const { words } = seen(session(threeDeal(0), { past }));
  expect(words.length).toBeLessThanOrEqual(2000);
  expect(words.endsWith("a!")).toBe(true);
  expect(words).not.toContain(past[0]);
  expect(words).toContain(`kind: poker.table|hand: ${code}`);
  expect(words).toContain("two rows: kind: poker.table");
});

test("players choice deals three-handed Hold'em, rotates the button, keeps history and resumes", () => {
  let reply = ask({ action: "deal" })!;
  expect(reply.game.deal.players).toBeUndefined();
  reply = ask({ action: "players", state: reply.game, value: 3 })!;
  expect(reply.game.deal.players).toBe(3);
  expect(reply.game.players).toBe(3);
  expect(reply.game.deal.button).toBe(0);
  expect(reply.isButton).toBe(true);
  expect(reply.words).toContain("three-player");
  expect(reply.words).toContain("Playing three-player Texas Hold’em");
  const opening = JSON.parse(JSON.stringify(reply.game)) as Session;
  expect(ask({ action: "resume", state: opening })!.block).toBe(reply.block);
  expect(reply.block).toContain("seat You 200");
  expect(reply.block).not.toContain("seat Opp1 200 7c2h");
  expect(reply.block.match(/^seat /gm)).toHaveLength(3);

  const finish = (current: Reply): Reply => {
    let next = current;
    for (let i = 0; i < 30 && !next.result; i++) {
      const { call, raise } = next.can!;
      const action = call ? "f" : "k";
      next = ask({ action, state: next.game })!;
    }
    expect(next.result).not.toBe("");
    return next;
  };
  const buttons: number[] = [];
  for (let i = 0; i < 3; i++) {
    expect(reply.game.deal.players).toBe(3);
    expect(reply.game.deal.button).toBe(i);
    buttons.push(reply.game.deal.button!);
    const ended = finish(reply);
    expect(ended.finished).toBeDefined();
    expect(ended.finished!.code.startsWith("holdem3;")).toBe(true);
    expect(ended.finished!.code.length).toBeLessThanOrEqual(600);
    const table = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${ended.finished!.code}`);
    if (table.drill) throw Error();
    expect(table.hand.frames.at(-1)!.pot).toBe(0);
    expect(table).toEqual(readTable(ended.block));
    expect(ended.game.hands).toBeGreaterThan(0);
    const resumed = ask({ action: "resume", state: JSON.parse(JSON.stringify(ended.game)) as Session })!;
    expect(resumed.words).toBe(ended.words);
    reply = ask({ action: "next", state: ended.game })!;
  }
  expect(buttons).toEqual([0, 1, 2]);
  expect(reply.game.deal.button).toBe(0);
  expect(reply.game.deal.cards.slice(0, 4)).not.toEqual(opening.deal.cards.slice(0, 4));
});

test("a three-handed decision can be taken back with the same cards, and bad saves are refused", () => {
  const base = ask({ action: "players", state: ask({ action: "deal" })!.game, value: 3 })!;
  const acted = ask({ action: "c", state: base.game })!;
  const back = ask({ action: "back", state: acted.game });
  expect(back).not.toBeNull();
  expect(back!.game.deal.cards).toEqual(base.game.deal.cards);
  expect(back!.game.deal.log).toEqual([]);
  expect(back!.game.isTaken).toBe(true);
  const good = session(threeDeal(0));
  expect(restore(good)).toEqual(good);
  for (const bad of [
    null,
    { ...good, players: 2 },
    { ...good, level: "gto" },
    { ...good, deal: { ...good.deal, cards: cards.slice(0, 10) } },
    { ...good, deal: { ...good.deal, log: ["r3"] } },
    { ...good, deal: { ...good.deal, log: ["r1.5"] } },
    { ...good, deal: { ...good.deal, button: 3 } },
    { ...good, deal: { ...good.deal, game: "omaha" } },
    { ...good, from: { block: "x", step: 0 } },
  ])
    expect(() => restore(bad)).toThrow();
  const oldStacks = { ...threeDeal(0), stacks: [200, 200, 200] };
  expect(multiState(oldStacks)).toBeUndefined();
  expect(multiState(threeDeal(0), [200, 200])).toBeUndefined();
  expect(multiState(threeDeal(0), [200, 200, 0])).toBeUndefined();
});

test("GTO study is unavailable with three players, and other games stay heads-up", () => {
  const two = ask({ action: "deal" })!;
  const gto = ask({ action: "level", state: two.game, value: "gto" })!;
  expect(gto.game.level).toBe("gto");
  const three = ask({ action: "players", state: gto.game, value: 3 })!;
  expect(three.game.level).not.toBe("gto");
  expect(three.game.deal.players).toBe(3);
  expect(ask({ action: "level", state: three.game, value: "gto" })).toBeNull();
  const omaha = ask({ action: "game", state: three.game, value: "omaha" })!;
  expect(omaha.game.players).toBeUndefined();
  expect(omaha.game.deal.players).toBeUndefined();
  expect(omaha.game.deal.game).toBe("omaha");
  expect(ask({ action: "players", state: omaha.game, value: 3 })).toBeNull();
});

test("a three-handed hand's code is readable, rejects junk, and is not only a two-player code", () => {
  const table = readTable(
    "kind: poker.table\nseat You 200 AsKd\nseat Opp1 200\nseat Opp2 200\nstreet pre \"You:p1 Opp1:p2 Opp2:c\"",
  );
  if (table.drill) throw Error();
  expect(rowsOf("holdem3;200;0;AsKd;-;-;/Yp1.Ap2.Bc")).toEqual(
    rowsOf(codeOf("kind: poker.table\nseat You 200 AsKd\nseat Opp1 200\nseat Opp2 200\nstreet pre \"You:p1 Opp1:p2 Opp2:c\"")),
  );
  for (const bad of [
    "holdem3;200;0;AsKd;-;-",
    "holdem3;200;0;AsKd;-;-;/Yp1.Op2",
    "holdem3;x;0;AsKd;-;-;/Yp1",
    "holdem3;200;3;AsKd;-;-;/Yp1",
    "holdem3;200;0;AsKd;-;-;/Yp1/x",
    "holdem3;200;0;AsKd;-;-;/Yp1.Ap2.Bc;AsKd/Yk",
  ])
    expect(() => readTable(`kind: poker.table\nhand: ${bad}`), bad).toThrow();
});

test("random three-handed hands draw every step, keep hidden cards hidden, and save for replay", () => {
  let reply = ask({ action: "players", state: ask({ action: "deal" })!.game, value: 3 })!;
  let ended = 0;
  let roll = 12345;
  const next = () => ((roll = (Math.imul(roll, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let guard = 0; ended < 10 && guard < 400; guard++) {
    const table = readTable(reply.block);
    if (table.drill) throw Error();
    expect(table.hand.frames).toHaveLength(reply.steps);
    expect(ask({ action: "resume", state: JSON.parse(JSON.stringify(reply.game)) as Session })!.block).toBe(reply.block);
    const visible = new Set([
      ...table.hand.frames.flatMap((frame) => frame.board),
      ...table.hand.frames.flatMap((frame) => frame.seats.flatMap((seat) => seat.cards)),
    ]);
    const deal = reply.game.deal as MultiDeal;
    for (const card of deal.cards) {
      if (visible.has(card)) continue;
      expect((reply.block + reply.words.split(" Last hands")[0]).replace(/hand: [^|\s]+/g, ""), card).not.toMatch(new RegExp(`${card}(?![a-z])`));
    }
    expect(reply.steps).toBeLessThanOrEqual(40);
    if (reply.result) {
      ended++;
      expect(reply.finished).toBeDefined();
      expect(reply.finished!.code.length).toBeLessThanOrEqual(600);
      const replay = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${reply.finished!.code}`);
      if (replay.drill) throw Error();
      expect(replay.hand.frames.at(-1)!.pot).toBe(0);
      if (ended < 10) reply = ask({ action: "next", state: reply.game })!;
      continue;
    }
    const { call, raise } = reply.can!;
    const chosen = next();
    const action =
      call && chosen < 0.15
        ? "f"
        : raise && chosen > 0.85
          ? (reply.top ? "r" : "b") + Math.max(raise.min, Math.min(raise.max, Math.floor(raise.min + (raise.max - raise.min) * 0.2)))
          : call
            ? "c"
            : "k";
    reply = ask({ action, state: reply.game })!;
    expect(reply, action).not.toBeNull();
  }
  expect(ended).toBe(10);
}, 30_000);

const MANY_CARDS = "As Kd 7c 2h Qs Js 3d 4c Ts 9h 5d 6h 8c 9c Th Jh Qd".split(" ");
const cardsFor = (players: number) => MANY_CARDS.slice(0, players * 2 + 5);
const dealFor = (players: 3 | 4 | 5 | 6, button: MultiSeat, log: string[] = [], more: Partial<MultiDeal> = {}): MultiDeal => ({
  game: "holdem",
  isButton: button === 0,
  players,
  button,
  cards: cardsFor(players),
  log,
  ...more,
});
const sessionFor = (d: MultiDeal, more: Partial<Session> = {}): Session => ({
  deal: d,
  game: "holdem",
  players: d.players,
  session: "s1",
  dealt: 1,
  won: 0,
  hands: 0,
  past: [],
  decisions: [],
  ...more,
});
const COUNT_WORD = { 3: "three", 4: "four", 5: "five", 6: "six" } as const;

test("three to six players post blinds clockwise and act in turn before and after the flop", () => {
  for (const players of [3, 4, 5, 6] as const) {
    for (let button = 0; button < players; button++) {
      const start = dealFor(players, button as MultiSeat);
      const info = multiState(start)!;
      expect(info.pot).toBe(3);
      // The button acts first only in three-handed; with more, the first after the big blind does.
      expect(info.toAct).toBe(((button + 3) % players) as MultiSeat);
      expect(info.draft.seats.map((seat) => seat.name)).toEqual(
        multiNames(players).slice(button).concat(multiNames(players).slice(0, button)),
      );
      expect(info.res.stacks.slice(0, 3)).toEqual([200, 199, 198]);
      expect(info.res.stacks.slice(3).every((chips) => chips === 200)).toBe(true);

      // Everyone calls or checks to the flop; the small blind opens after it.
      const flop = multiState(dealFor(players, button as MultiSeat, [...Array(players - 1).fill("c"), "k"]))!;
      expect(flop.street).toBe(1);
      expect(flop.pot).toBe(2 * players);
      expect(flop.board).toEqual(cardsFor(players).slice(players * 2, players * 2 + 3));
      expect(flop.toAct).toBe(((button + 1) % players) as MultiSeat);
    }
  }
});

test("four to six players split an all-in pot between tied best hands, and every seat is counted", () => {
  // You 7c8d, Opp1 AhKd, Opp2 AdQd, Opp3 KsQs; Opp1 and Opp2 tie with an ace-to-five straight.
  const hand: MultiDeal = {
    game: "holdem",
    isButton: true,
    players: 4,
    button: 0,
    cards: ["7c", "8d", "Ah", "Kd", "Ad", "Qd", "Ks", "Qs", "2c", "3d", "4h", "5s", "9c"],
    log: ["r200", "c", "c", "c"],
  };
  const info = multiState(hand)!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(-200);
  expect(info.res.stacks).toEqual([0, 400, 400, 0]);
  expect(info.res.awards).toEqual([[1, "w400"], [2, "w400"]]);
  const table = multiTable(hand, info)!;
  const read = readTable(table.block);
  if (read.drill) throw Error();
  expect(read.hand.frames).toHaveLength(table.steps);
  expect(read.hand.frames.at(-1)!.pot).toBe(0);
  expect(read.hand.frames.at(-1)!.seats.map((seat) => [seat.id, seat.stack])).toEqual([
    ["You", 0],
    ["Opp1", 400],
    ["Opp2", 400],
    ["Opp3", 0],
  ]);
  expect(table.block).toMatch(/street show "Opp1:w400 Opp2:w400"/);
  expect(table.block).toMatch(/deal="Opp1:AhKd Opp2:AdQd Opp3:KsQs"/);
  expect(codeOf(table.block).startsWith("holdem4;")).toBe(true);
});

test("four to six players split side pots to their best hands, and every seat settles", () => {
  // You 50, Opp2 100, Opp1 and Opp3 200: Opp2 wins the main and first side pot, Opp1 the second.
  const cardsNow = ["Ks", "Kd", "Qs", "Qd", "As", "Ad", "7c", "2h", "Jc", "9c", "4d", "3h", "8s"];
  const hand: MultiDeal = {
    game: "holdem",
    isButton: true,
    players: 4,
    button: 0,
    cards: cardsNow,
    log: ["r200", "c", "c", "c"],
  };
  const info = multiState(hand, [50, 200, 100, 200])!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(-50);
  expect(info.res.stacks).toEqual([0, 200, 350, 0]);
  expect(info.res.awards).toEqual([[2, "w200"], [2, "w150"], [1, "w200"]]);
  const table = multiTable(hand, info)!;
  const read = readTable(table.block);
  if (read.drill) throw Error();
  expect(read.hand.frames).toHaveLength(table.steps);
  expect(read.hand.frames.at(-1)!.pot).toBe(0);
  expect(read.hand.frames.at(-1)!.seats.map((seat) => [seat.id, seat.stack])).toEqual([
    ["You", 0],
    ["Opp1", 200],
    ["Opp2", 350],
    ["Opp3", 0],
  ]);
  expect(table.block).toMatch(/street show "Opp2:w200 Opp2:w150 Opp1:w200"/);
  expect(table.block).toMatch(/deal="Opp1:QsQd Opp2:AsAd Opp3:7c2h"/);
  expect(codeOf(table.block).startsWith("holdem4;")).toBe(true);
});

test("with four to six players hidden and undealt cards stay out of the table, words and code", () => {
  for (const players of [4, 5, 6] as const) {
    const all = cardsFor(players);
    const start = dealFor(players, 0);
    const shown = seen(sessionFor(start));
    const known = new Set(all.slice(0, 2));
    for (const card of all.slice(2)) {
      if (known.has(card)) continue;
      expect((shown.block + shown.words).replace(/hand: [^|\s]+/g, ""), card).not.toMatch(new RegExp(`${card}(?![a-z])`));
    }
    const rest = deck.filter((card) => !known.has(card)).reverse();
    const swapped = all.map((card) => (known.has(card) ? card : rest.pop()!));
    expect(swapped).not.toEqual(all);
    expect(seen(sessionFor(dealFor(players, 0, [], { cards: swapped })))).toEqual(shown);
  }
  // At a four-player showdown only those still in show; the folded seat's cards stay hidden.
  const foldDeal = dealFor(4, 0, ["f", "c", "c", "k", ...Array(9).fill("k")]);
  const info = multiState(foldDeal)!;
  expect(info.done).toBe(true);
  const table = multiTable(foldDeal, info)!;
  expect(table.block).toContain("Opp1:7c2h");
  expect(table.block).toContain("Opp2:QsJs");
  expect(table.block).not.toContain("3d4c");
  const shown = seen(sessionFor(foldDeal));
  expect(shown.words).toContain("Opp1 showed 7c 2h");
  expect(shown.words).toContain("Opp2 showed Qs Js");
  expect(shown.words).not.toMatch(/Opp3 showed|3d 4c/);
  expect(codeOf(table.block)).not.toContain("3d4c");
});

test("with four to six players each opponent decides only from its own cards and public play", () => {
  for (const players of [4, 6] as const) {
    const original = cardsFor(players);
    const start = dealFor(players, 0);
    const info = multiState(start)!;
    const seat = info.toAct!;
    expect(seat).not.toBe(0);
    // Swap the learner's cards with another opponent's, keeping the actor's cards and the board.
    const other = (Array.from({ length: players }, (_, i) => i as MultiSeat).find((each) => each !== 0 && each !== seat))!;
    const swapped = [...original];
    for (const at of [0, 1]) [swapped[at], swapped[other * 2 + at]] = [swapped[other * 2 + at]!, swapped[at]!];
    const a = multiView(info, seat)!;
    const b = multiView(multiState(dealFor(players, 0, [], { cards: swapped }))!, seat)!;
    expect(b).toEqual(a);
    expect(a.hand).toEqual(original.slice(seat * 2, seat * 2 + 2));
    const rolls = () => {
      const list = [0.1, 0.65, 0.42, 0.91, 0.3, 0.77, 0.55, 0.2];
      let i = 0;
      return () => list[i++ % list.length]!;
    };
    expect(multiDecide(a, rolls())).toBe(multiDecide(b, rolls()));
  }
  // After the learner's call every other seat has acted, and all their moves are legal.
  const pre = Array(3).fill("c") as string[];
  const reply = ask({ action: "c", state: sessionFor(dealFor(6, 0, pre)) })!;
  expect(reply).not.toBeNull();
  const info = multiState(reply.game.deal as MultiDeal)!;
  for (const logical of [1, 2, 3, 4, 5] as const) {
    expect(info.actions.some((action) => action.logical === logical)).toBe(true);
  }
  for (const action of info.actions) expect(action.move).toMatch(/^(?:[fk]|c|r[1-9]\d{0,8})$/);
});

test("with four to six players the coach gives the price and share against the field without hidden cards", () => {
  for (const players of [4, 5, 6] as const) {
    // The seats before the learner call, so the learner faces the big blind.
    const log = Array(players - 3).fill("c") as string[];
    const d = dealFor(players, 0, log);
    const info = multiState(d)!;
    expect(info.toAct).toBe(0);
    const pot = 3 + 2 * (players - 3);
    const { said, short } = multiCoach(info, "c");
    expect(said).toMatch(new RegExp(`^Pot odds: 2 to win ${pot}, so a call needs \\d+%\\. Your share was about \\d+% against ${players - 1} opponents`));
    expect(said).toContain("assuming random hands");
    expect(said).not.toMatch(/best|should/);
    expect(short).toMatch(/^pre: c, share \d+%, call 2 needs \d+%\.$/);
    for (const card of cardsFor(players).slice(2)) {
      expect(said).not.toContain(card);
      expect(short).not.toContain(card);
    }
    const shown = seen(sessionFor(d, { said }));
    for (const card of cardsFor(players).slice(2)) {
      expect(shown.block).not.toMatch(new RegExp(`${card}(?![a-z])`));
      expect(shown.words.replace(/hand: [^|\s]+/g, "")).not.toMatch(new RegExp(`${card}(?![a-z])`));
    }
  }
});

test("four to six players rotate the button, keep history, resume and replay", () => {
  for (const players of [4, 5, 6] as const) {
    let reply = ask({ action: "deal" })!;
    reply = ask({ action: "players", state: reply.game, value: players })!;
    expect(reply.game.deal.players).toBe(players);
    expect(reply.game.players).toBe(players);
    expect(reply.game.deal.button).toBe(0);
    expect(reply.isButton).toBe(true);
    expect(reply.names).toEqual(multiNames(players));
    expect(reply.words).toContain(`${COUNT_WORD[players]}-player`);
    expect(reply.words).toContain(`Playing ${COUNT_WORD[players]}-player Texas Hold’em`);
    const opening = JSON.parse(JSON.stringify(reply.game)) as Session;
    expect(ask({ action: "resume", state: opening })!.block).toBe(reply.block);
    expect(reply.block).toContain("seat You 200");
    for (let other = 1; other < players; other++) expect(reply.block).not.toContain(`seat Opp${other} 200 ${cardsFor(players)[other * 2]}`);
    expect(reply.block.match(/^seat /gm)).toHaveLength(players);
    expect(codeOf(reply.block).startsWith(`holdem${players};`)).toBe(true);

    const finish = (current: Reply): Reply => {
      let next = current;
      for (let i = 0; i < 60 && !next.result; i++) {
        const { call } = next.can!;
        const action = call ? "f" : "k";
        next = ask({ action, state: next.game })!;
      }
      expect(next.result).not.toBe("");
      return next;
    };
    const buttons: number[] = [];
    for (let i = 0; i < players; i++) {
      expect(reply.game.deal.players).toBe(players);
      expect(reply.game.deal.button).toBe(i);
      buttons.push(reply.game.deal.button!);
      const ended = finish(reply);
      expect(ended.finished).toBeDefined();
      expect(ended.finished!.code.startsWith(`holdem${players};`)).toBe(true);
      expect(ended.finished!.code.length).toBeLessThanOrEqual(600);
      expect(ended.game.past.at(-1)).toContain(`hand: holdem${players};`);
      const table = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${ended.finished!.code}`);
      if (table.drill) throw Error();
      expect(table.hand.frames.at(-1)!.pot).toBe(0);
      expect(table).toEqual(readTable(ended.block));
      expect(ended.game.hands).toBeGreaterThan(0);
      const resumed = ask({ action: "resume", state: JSON.parse(JSON.stringify(ended.game)) as Session })!;
      expect(resumed.words).toBe(ended.words);
      reply = ask({ action: "next", state: ended.game })!;
    }
    expect(buttons).toEqual(Array.from({ length: players }, (_, i) => i));
    expect(reply.game.deal.button).toBe(0);
    expect(reply.game.deal.cards.slice(0, players * 2)).not.toEqual(opening.deal.cards.slice(0, players * 2));
  }
}, 30_000);

test("four to six player decisions can be taken back with the same cards, and bad saves are refused", () => {
  for (const players of [4, 6] as const) {
    const base = ask({ action: "players", state: ask({ action: "deal" })!.game, value: players })!;
    const acted = ask({ action: "c", state: base.game })!;
    const back = ask({ action: "back", state: acted.game });
    expect(back).not.toBeNull();
    expect(back!.game.deal.cards).toEqual(base.game.deal.cards);
    expect(back!.game.deal.log).toEqual(base.game.deal.log);
    expect(back!.game.deal.players).toBe(players);
    expect(back!.game.isTaken).toBe(true);
    expect(back!.can).toEqual(base.can);
    const good = sessionFor(base.game.deal as MultiDeal);
    expect(restore(good)).toEqual(good);
    for (const bad of [
      null,
      { ...good, players: 2 },
      { ...good, players: 7 },
      { ...good, level: "gto" },
      { ...good, deal: { ...good.deal, cards: cardsFor(players).slice(0, -1) } },
      { ...good, deal: { ...good.deal, log: ["r1"] } },
      { ...good, deal: { ...good.deal, log: ["r1.5"] } },
      { ...good, deal: { ...good.deal, button: players } },
      { ...good, deal: { ...good.deal, stacks: Array(players).fill(200) } },
      { ...good, deal: { ...good.deal, game: "omaha" } },
      { ...good, from: { block: "x", step: 0 } },
    ])
      expect(() => restore(bad)).toThrow();
  }
});

test("a long six-player hand fits the table's 40 steps and replays", () => {
  // Preflop the learner raises to 4 and everyone calls. Flop: five checks, Opp3 bets 2, everyone calls.
  // Turn: Opp4 and Opp5 check, leaving the learner to act. Uncapped turn and river bets reached 41-43 steps.
  const log = [
    "r4", "c", "c", "c", "c", "c",
    "k", "k", "k", "k", "k", "r2", "c", "c", "c", "c", "c",
    "k", "k",
  ];
  const saved = sessionFor(dealFor(6, 3, log));
  let reply = ask({ action: "resume", state: JSON.parse(JSON.stringify(saved)) })!;
  expect(reply).not.toBeNull();
  // The no-more-bets projection reserves the longest possible showdown, so a small bet is refused;
  // only the all-in raise, which ends the betting at once, still fits.
  expect(reply.can?.raise).toEqual({ min: 194, max: 194 });
  expect(ask({ action: "b2", state: reply.game })).toBeNull();
  for (let i = 0; i < 20 && !reply.result; i++) {
    expect(reply.steps).toBeLessThanOrEqual(40);
    const table = readTable(reply.block);
    if (table.drill) throw Error();
    expect(table.hand.frames).toHaveLength(reply.steps);
    reply = ask({ action: reply.can!.call ? "c" : "k", state: reply.game })!;
    expect(reply).not.toBeNull();
  }
  expect(reply.result).not.toBe("");
  expect(reply.steps).toBeLessThanOrEqual(40);
  expect(reply.steps).toBe(38);
  const table = readTable(reply.block);
  if (table.drill) throw Error();
  expect(table.hand.frames).toHaveLength(reply.steps);
  expect(table.hand.frames.at(-1)!.pot).toBe(0);
  expect(reply.finished).toBeDefined();
  expect(reply.finished!.code.startsWith("holdem6;")).toBe(true);
  const replay = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${reply.finished!.code}`);
  if (replay.drill) throw Error();
  expect(replay.hand.frames.at(-1)!.pot).toBe(0);
  // All in finishes the same hand with fewer steps and is still drawable.
  let allIn = ask({ action: "resume", state: JSON.parse(JSON.stringify(saved)) })!;
  while (!allIn.result) {
    const action = allIn.can?.raise ? "b" + allIn.can.raise.max : allIn.can!.call ? "c" : "k";
    allIn = ask({ action, state: allIn.game })!;
    expect(allIn).not.toBeNull();
    expect(allIn.steps).toBeLessThanOrEqual(40);
  }
  const allInTable = readTable(allIn.block);
  if (allInTable.drill) throw Error();
  expect(allInTable.hand.frames).toHaveLength(allIn.steps);
  expect(allInTable.hand.frames.at(-1)!.pot).toBe(0);
});

test("a raise held back to fit the table is explained in the learner note and tutor words", () => {
  // With the learner on the button and three callers in front, raising to 4 would leave no room for the rest.
  const saved = sessionFor(dealFor(6, 0, ["c", "c", "c"]));
  const reply = ask({ action: "resume", state: JSON.parse(JSON.stringify(saved)) })!;
  expect(reply).not.toBeNull();
  expect(reply.can).toEqual({ call: 2, raise: { min: 200, max: 200 } });
  expect(reply.note).toBe("Raising is normally allowed; smaller raises are held back to fit the table’s 40 steps, leaving all in.");
  expect(reply.words).toContain(
    "Legal: fold or call 2, or go all in for 200. Raising is normally allowed; smaller raises are held back to fit the table’s 40 steps, leaving all in.",
  );
  expect(ask({ action: "b4", state: reply.game })).toBeNull();
  const allIn = ask({ action: "r200", state: reply.game });
  expect(allIn).not.toBeNull();
  expect(allIn!.steps).toBeLessThanOrEqual(40);
  const table = readTable(allIn!.block);
  if (table.drill) throw Error();
  expect(table.hand.frames).toHaveLength(allIn!.steps);
});

test("GTO study is unavailable with four to six players, returns to Standard, and other games stay heads-up", () => {
  for (const players of [4, 5, 6] as const) {
    const two = ask({ action: "deal" })!;
    const gto = ask({ action: "level", state: two.game, value: "gto" })!;
    expect(gto.game.level).toBe("gto");
    const multi = ask({ action: "players", state: gto.game, value: players })!;
    expect(multi.game.level).not.toBe("gto");
    expect(multi.game.level === undefined || multi.game.level === "standard").toBe(true);
    expect(multi.game.method).toBeUndefined();
    expect(multi.game.deal.players).toBe(players);
    expect(multi.game.players).toBe(players);
    expect(ask({ action: "level", state: multi.game, value: "gto" })).toBeNull();
    const omaha = ask({ action: "game", state: multi.game, value: "omaha" })!;
    expect(omaha.game.players).toBeUndefined();
    expect(omaha.game.deal.players).toBeUndefined();
    expect(omaha.game.deal.game).toBe("omaha");
    expect(ask({ action: "players", state: omaha.game, value: players })).toBeNull();
  }
  for (const bad of [0, 1, 7, "4", 3.5]) {
    const two = ask({ action: "deal" })!;
    expect(ask({ action: "players", state: two.game, value: bad }), String(bad)).toBeNull();
  }
});

test("four to six player hand codes keep seat order, hide cards until shown, and reject junk", () => {
  expect(rowsOf("holdem4;200;1;AsKd;-;-;-;/Yp1.Ap2.Bp3.Cc")).toEqual([
    "seat Opp1 200",
    "seat Opp2 200",
    "seat Opp3 200",
    "seat You 200 AsKd",
    'street pre "You:p1 Opp1:p2 Opp2:p3 Opp3:c"',
  ]);
  for (const players of [3, 4, 5, 6] as const) {
    const d = dealFor(players, players === 3 ? 1 : 2);
    const info = multiState(d)!;
    const block = multiTable(d, info)!.block;
    const code = codeOf(block);
    expect(code.startsWith(`holdem${players};`)).toBe(true);
    const table = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${code}`);
    if (table.drill) throw Error();
    expect(table).toEqual(readTable(block));
  }
  const start = dealFor(6, 0);
  const opening = codeOf(multiTable(start, multiState(start)!)!.block);
  for (const card of cardsFor(6).slice(2)) expect(opening).not.toContain(card);
  for (const bad of [
    "holdem4;200;0;AsKd;-;-;-",
    "holdem4;200;4;AsKd;-;-;-;/Yp1",
    "holdem4;x;0;AsKd;-;-;-;/Yp1",
    "holdem4;200;0;AsKd;-;-;-;/Yp1.Dp2",
    "holdem4;200;0;AsKd;-;-;-;/Yp1.Op2",
    "holdem4;200;0;AsKd;-;-;-;/Yp1/x",
    "holdem6;200;0;AsKd;-;-;-;-;-;/Yp1.Ap2.Bp3.Cp4.Fp5",
    "holdem6;200;6;AsKd;-;-;-;-;-;/Yp1",
  ])
    expect(() => readTable(`kind: poker.table\nhand: ${bad}`), bad).toThrow();
});

test("random four to six player hands draw every step, keep hidden cards hidden, and save for replay", () => {
  for (const players of [4, 5, 6] as const) {
    let reply = ask({ action: "players", state: ask({ action: "deal" })!.game, value: players })!;
    let ended = 0;
    let roll = 23456 + players;
    const next = () => ((roll = (Math.imul(roll, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    for (let guard = 0; ended < 5 && guard < 600; guard++) {
      const table = readTable(reply.block);
      if (table.drill) throw Error();
      expect(table.hand.frames).toHaveLength(reply.steps);
      expect(reply.steps).toBeLessThanOrEqual(40);
      expect(ask({ action: "resume", state: JSON.parse(JSON.stringify(reply.game)) as Session })!.block).toBe(reply.block);
      const visible = new Set([
        ...table.hand.frames.flatMap((frame) => frame.board),
        ...table.hand.frames.flatMap((frame) => frame.seats.flatMap((seat) => seat.cards)),
      ]);
      const deal = reply.game.deal as MultiDeal;
      for (const card of deal.cards) {
        if (visible.has(card)) continue;
        expect((reply.block + reply.words.split(" Last hands")[0]).replace(/hand: [^|\s]+/g, ""), card).not.toMatch(new RegExp(`${card}(?![a-z])`));
      }
      if (reply.result) {
        ended++;
        expect(reply.finished).toBeDefined();
        expect(reply.finished!.code.startsWith(`holdem${players};`)).toBe(true);
        expect(reply.finished!.code.length).toBeLessThanOrEqual(600);
        const replay = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${reply.finished!.code}`);
        if (replay.drill) throw Error();
        expect(replay.hand.frames.at(-1)!.pot).toBe(0);
        if (ended < 5) reply = ask({ action: "next", state: reply.game })!;
        continue;
      }
      const { call, raise } = reply.can!;
      const chosen = next();
      const action =
        call && chosen < 0.15
          ? "f"
          : raise && chosen > 0.85
            ? (reply.top ? "r" : "b") + Math.max(raise.min, Math.min(raise.max, Math.floor(raise.min + (raise.max - raise.min) * 0.2)))
            : call
              ? "c"
              : "k";
      reply = ask({ action, state: reply.game })!;
      expect(reply, action).not.toBeNull();
    }
    expect(ended).toBe(5);
  }
}, 60_000);
