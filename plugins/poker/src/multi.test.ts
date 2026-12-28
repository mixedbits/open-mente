import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { codeOf, rowsOf } from "./code.ts";
import { deck } from "./equity.ts";
import { multiCoach, multiDecide, multiState, multiTable, multiView, type MultiDeal, type MultiSeat } from "./multi.ts";
import { practice, restore, seen, type Session } from "./practice.ts";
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

test("a short all-in builds a main pot and a side pot, and each is paid to its best hand", () => {
  const sideCards = "As Ad Ks Kd Qs Qd 2c 7h 9d 3c 4h".split(" ");
  const hand: MultiDeal = {
    ...deal(["r50", "c", "c", "r100", "c", "k", "k", "k", "k"], { cards: sideCards }),
    stacks: [50, 200, 300],
  };
  const info = multiState(hand)!;
  expect(info.done).toBe(true);
  expect(info.net).toBe(100);
  expect(info.res.stacks).toEqual([150, 250, 150]);
  const table = multiTable(hand, info)!;
  const read = readTable(table.block);
  if (read.drill) throw Error();
  expect(read.hand.frames).toHaveLength(table.steps);
  expect(read.hand.frames.at(-1)!.pot).toBe(0);
  expect(read.hand.frames.at(-1)!.seats.map((seat) => seat.stack)).toEqual([150, 250, 150]);
  expect(table.block).toMatch(/street show "You:w150 Opp1:w200"/);
  expect(table.block).toMatch(/deal="[^"]*Opp1:KsKd[^"]*Opp2:QsQd/);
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
  // Every choice made by multiDecide can be appended to the hand.
  for (const seat of [1, 2] as const) {
    const view = multiView(info, seat);
    if (!view) continue;
    const move = multiDecide(view, () => 0.6);
    const next = { ...(reply.game.deal as MultiDeal), log: [...(reply.game.deal as MultiDeal).log, move] };
    if (move === "f" || move === "k" || move === "c" || /^r\d+$/.test(move)) expect(multiState(next)).toBeDefined();
  }
});

test("the coach's words give the price and share against the field, never hidden cards or a best move", () => {
  const info = multiState(threeDeal(0))!;
  const { said, short } = multiCoach(info, "c");
  expect(said).toMatch(/^Pot odds: 2 to win 3, so a call needs 40%\. Your share was about \d+% against 2 opponents/);
  expect(said).not.toMatch(/best|should|7c|2h|Qs|Js/);
  expect(short).toMatch(/^pre: c, share \d+%, call 2 needs 40%\./);
  expect(seen(session(threeDeal(0), { said })).words).not.toMatch(/7c|2h|Qs|Js/);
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
  if (back) {
    expect(back.game.deal.cards).toEqual(base.game.deal.cards);
    expect(back.game.deal.log).toEqual([]);
    expect(back.game.isTaken).toBe(true);
  }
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
