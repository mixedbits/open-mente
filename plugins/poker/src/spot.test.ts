import { expect, test } from "vitest";
import { randomStream } from "@openmente/simulation-sdk";
import { sample } from "@openmente/simulation-sdk/math";
import { answer } from "./answer.ts";
import { deck } from "./equity.ts";
import { legal, played, type Deal } from "./rules.ts";
import { practice, seen, type Session } from "./practice.ts";
import { readSpot, spotAt } from "./spot.ts";
import { readTable } from "./table.ts";

type Reply = NonNullable<Awaited<ReturnType<typeof practice>>>;
const ask = (data: object) => answer({ id: 1, method: "ask", kind: "table", data: data as never }) as Reply | null;
const { next } = randomStream(5);
/** Any move there is. */
function some(state: NonNullable<ReturnType<typeof played>>, folds = 0.05): string {
  const { call, raise } = legal(state)!;
  const x = next();
  if (call && x < folds) return "f";
  if (!raise || x < 0.6) return call ? "c" : "k";
  return (Math.max(...state.paid) ? "r" : "b") + Math.min(raise.max, raise.min + Math.floor(next() * state.pot));
}

test("a hand read back from any of its steps stands as it did when it was played", () => {
  let tried = 0;
  for (let i = 0; i < 150; i++) {
    const deal: Deal = { game: "holdem", isButton: i % 2 === 0, cards: sample(next, deck, 9), log: [] };
    for (let state = played(deal)!; !state.end && deal.log.length < 20; state = played(deal)!) {
      const { block, steps } = seen({ deal, game: "holdem", session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] });
      const { start, isButton, hand } = readSpot(block, steps - 1);
      const again = played({ game: "holdem", isButton, cards: deal.cards, log: [], start })!;
      expect({ again, isButton, hand }).toEqual({ again: state, isButton: deal.isButton, hand: deal.cards.slice(0, 2) });
      const move = some(state);
      expect(played({ game: "holdem", isButton, cards: deal.cards, log: [move], start })).toEqual(played({ ...deal, log: [...deal.log, move] }));
      deal.log.push(move);
      tried++;
    }
  }
  expect(tried).toBeGreaterThan(400);
});

const three = `kind: poker.table
title: Three to the flop
seat A 100 AsKd
seat B 60
seat C 150 7h7d
street pre "B:p1 C:p2 A:r6 B:c C:c"
street flop "B:k C:k A:b9 B:f C:r30 A:c" cards=Kc7s2d
street turn "C:b50 A:f" cards=9h`;
const at = (block: string, step: number) => {
  const table = readTable(block);
  if (table.drill) throw Error();
  return spotAt(table.hand, step);
};
test("with a third player out, the two left play on, for the whole pot", () => {
  // Three are in until B folds.
  for (const step of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) expect(at(three, step)).toBeUndefined();
  const facing = at(three, 11)!;
  expect(facing.names).toEqual(["C", "A"]);
  expect(facing.start).toMatchObject({ toAct: 0, pot: 27, paid: [0, 9], stacks: [144, 85], least: 9, street: 1 });
  const raised = at(three, 12)!;
  expect(raised.names).toEqual(["A", "C"]);
  expect(raised.start).toMatchObject({ toAct: 0, pot: 57, paid: [9, 30], least: 21, stack: 100 });
  // The street is over: nobody is to act until the next card.
  expect(at(three, 13)).toBeUndefined();
  expect(at(three, 14)!.start).toMatchObject({ street: 2, toAct: 0, pot: 78, paid: [0, 0], least: 2 });
  expect(at(three, 15)!.isButton).toBe(true);
  expect(at(three, 16)).toBeUndefined();
});
test("what the other can't match comes back", () => {
  const { start, streets } = at('kind: poker.table\nseat A 40 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop "B:b98" cards=2c7dJh', 7)!;
  expect(start).toMatchObject({ pot: 42, paid: [0, 38], stacks: [38, 60], toAct: 0 });
  expect(streets.at(-1)!.words).toEqual(["B:b98", "B:u60"]);
  // All in is what the shorter stack can match.
  const reply = ask({ action: "from", block: 'kind: poker.table\nseat A 100 AsKd\nseat B 60\nstreet pre "A:p1 B:p2 A:r6 B:c"\nstreet flop "B:k" cards=2c7dJh', step: 7 })!;
  expect([reply.can!.raise!.max, reply.all]).toEqual([54, 54]);
});
test("a hand told to its end, as the lesson writer is shown", () => {
  for (const show of ['"A:w12"', '"A:w12" deal="B:AdAh"', 'A:w12 deal="B:AdAh"']) {
    const block = `kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop "B:b4 A:c" cards=2c7dJh\nstreet turn cards=3c\nstreet river cards=4c\nstreet show ${show}`;
    expect([3, 4, 6, 7].filter((step) => at(block, step)), show).toEqual([3, 4, 6, 7]);
    expect(at(block, 12)).toBeUndefined();
  }
});
test("seats that aren't told from the button on aren't gone on with in the wrong order", () => {
  expect(at('kind: poker.table\nseat Hero 100 AsKd\nseat Villain 100\nstreet pre "Villain:p1 Hero:p2 Villain:c Hero:k"', 3)).toBeUndefined();
  expect(at('kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop "A:b2" cards=2c7dJh', 7)).toBeUndefined();
});
test("called all in, there is nothing left to decide", () => {
  const { start, isButton } = at('kind: poker.table\nseat A 2\nseat B 100 AsKd\nstreet pre "A:p1 B:p2"', 3)!;
  expect(played({ game: "holdem", isButton, cards: sample(next, deck, 9), log: ["c"], start })!.end?.isShown).toBe(true);
});
test("no playing on without the learner's cards, or once it is over", () => {
  const hand = (rows: string) => "kind: poker.table\n" + rows;
  expect(at(hand('seat A 100\nseat B 100\nstreet pre "A:p1 B:p2"'), 3)).toBeUndefined();
  expect(at(hand('game 27\nseat A 100\nseat B 100\nstreet deal "A:p5 B:p10"'), 3)).toBeUndefined();
  expect(at(hand('seat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:f B:w3"'), 4)).toBeUndefined();
  expect(at(hand('seat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:f B:w3"'), 5)).toBeUndefined();
  expect(at(hand('seat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2"'), 3)!.start.toAct).toBe(0);
  expect(ask({ action: "from", block: three, step: 5 })).toBeNull();
});
test("Omaha and Omaha Hi/Lo alone are played on from a step, redealing only hidden cards", () => {
  for (const [game, blind, bet] of [["omaha", 1, 10], ["omaha8", 5, 10]] as const) {
    const block = `kind: poker.table\ngame ${game}\nseat A 500 AsKdQhJc\nseat B 500\nstreet pre "A:p${blind} B:p${blind * 2} A:c B:k"\nstreet flop "B:b${bet}" cards=2c7dJh`;
    const table = readTable(block);
    if (table.drill) throw Error();
    const step = table.hand.frames.findIndex((frame) => frame.action.startsWith("B · Bets"));
    const spot = spotAt(table.hand, step)!;
    expect(spot.game).toBe(game);
    expect(spot.hand).toEqual(["As", "Kd", "Qh", "Jc"]);
    expect(spot.start.board).toEqual(["2c", "7d", "Jh"]);
    const reply = ask({ action: "from", block, step })!;
    expect(reply.game.game).toBe(game);
    expect(reply.game.deal.cards.slice(0, 4)).toEqual(["As", "Kd", "Qh", "Jc"]);
    expect(reply.game.deal.cards.slice(-5).slice(0, 3)).toEqual(["2c", "7d", "Jh"]);
    expect(new Set(reply.game.deal.cards).size).toBe(13);
    expect(reply.can).toBeTruthy();
    const move = reply.can!.call ? "c" : "k";
    const next = ask({ action: move, state: JSON.parse(JSON.stringify(reply.game)) as Session })!;
    expect(next.game.deal.game).toBe(game);
  }
});

test("played on to the end from a lesson's hand, it can always be drawn, and shows no dealt card early", () => {
  for (let i = 0; i < 8; i++) {
    let reply = ask({ action: "from", block: three, step: [11, 12, 14, 15][i % 4] })!;
    for (let moves = 0; moves < 12; moves++) {
      const table = readTable(reply.block);
      if (table.drill) throw Error();
      expect(table.hand.frames).toHaveLength(reply.steps);
      const { cards } = reply.game.deal;
      const known = [...cards.slice(0, 2), ...table.hand.frames.at(-1)!.board];
      if (!/opponent showed/.test(reply.words)) for (const card of cards) if (!known.includes(card)) expect(reply.block + reply.words).not.toMatch(new RegExp(`${card}(?![a-z])`));
      expect(new Set(cards).size).toBe(9);
      if (!reply.can) break;
      reply = ask({ action: some(played(reply.game.deal)!), state: JSON.parse(JSON.stringify(reply.game)) as Session })!;
    }
    expect(reply.words).toContain("Playing on from step");
    if (!reply.can) {
      const end = readTable(reply.block);
      if (!end.drill) expect(end.hand.frames.at(-1)!.pot).toBe(0);
      const again = ask({ action: "next", state: reply.game })!;
      expect(again.game.deal.cards.slice(0, 2)).toEqual(reply.game.deal.cards.slice(0, 2));
      expect(again.game.hands).toBe(1);
    }
  }
}, 30_000);
test("an Omaha hand played on to its end keeps hidden cards out of the table and words", () => {
  const block = 'kind: poker.table\ngame omaha\nseat A 200 AsKdQhJc\nseat B 200\nstreet pre "A:p1 B:p2 A:r6 B:c"\nstreet flop "B:b10" cards=2c7dJh';
  let reply = ask({ action: "from", block, step: 7 })!;
  for (let moves = 0; moves < 12; moves++) {
    const table = readTable(reply.block);
    if (table.drill) throw Error();
    const { cards } = reply.game.deal;
    const known = [...cards.slice(0, 4), ...table.hand.frames.at(-1)!.board];
    if (!/opponent showed/.test(reply.words)) for (const card of cards) if (!known.includes(card)) expect(reply.block + reply.words).not.toMatch(new RegExp(`${card}(?![a-z])`));
    expect(new Set(cards).size).toBe(13);
    if (!reply.can) break;
    reply = ask({ action: some(played(reply.game.deal)!), state: JSON.parse(JSON.stringify(reply.game)) as Session })!;
  }
  expect(reply.words).toContain("Playing on from step");
  if (!reply.can) {
    const end = readTable(reply.block);
    if (!end.drill) expect(end.hand.frames.at(-1)!.pot).toBe(0);
  }
}, 20_000);
test.each(["stud", "stud8"] as const)("a %s hand can be played on from a street, keeping upcards and redealing hidden cards", (game) => {
  const block = `kind: poker.table
game ${game}
seat A 500 AsKdQh
seat B 500 ????6c
street third "A:a2 B:a2 B:p4 A:c"
street fourth "A:b10 B:c" deal="A:5s B:7c"
street fifth "A:b20 B:c" deal="A:8s B:9c"`;
  const table = readTable(block);
  if (table.drill) throw Error();
  const step = table.hand.frames.findIndex((frame) => frame.action === "B · Posts 4");
  const spot = spotAt(table.hand, step)!;
  expect(spot).toMatchObject({ game, names: ["A", "B"], hand: ["As", "Kd", "Qh"], start: { street: 0, toAct: 0, paid: [0, 4], pot: 8, acted: 1 } });
  expect(spot.opponent).toEqual([undefined, undefined, "6c"]);
  const reply = ask({ action: "from", block, step })!;
  expect(reply.game.game).toBe(game);
  expect(reply.game.deal.cards.slice(0, 3)).toEqual(["As", "Kd", "Qh"]);
  expect(reply.game.deal.cards[9]).toBe("6c");
  expect(new Set(reply.game.deal.cards).size).toBe(14);
  const known = new Set(["As", "Kd", "Qh", "6c"]);
  if (!/opponent showed/.test(reply.words)) for (const card of reply.game.deal.cards) if (!known.has(card)) expect(reply.block + reply.words).not.toMatch(new RegExp(`${card}(?![a-z])`));
  expect(ask({ action: "resume", state: JSON.parse(JSON.stringify(reply.game)) })!.game.deal.cards).toEqual(reply.game.deal.cards);
});
test("a Stud hand played on to its end keeps hidden cards out of the table and words", () => {
  const block = `kind: poker.table
game stud
seat A 500 AsKdQh
seat B 500 ????6c
street third "A:a2 B:a2 B:p4 A:c"
street fourth "A:b10 B:c" deal="A:5s B:7c"`;
  let reply = ask({ action: "from", block, step: 6 })!;
  for (let moves = 0; moves < 12; moves++) {
    const table = readTable(reply.block);
    if (table.drill) throw Error();
    const { cards } = reply.game.deal;
    const known = new Set(table.hand.frames.flatMap((frame) => frame.seats.flatMap((seat) => seat.cards)).filter((card) => card !== "??"));
    if (!/opponent showed/.test(reply.words)) for (const card of cards) if (!known.has(card)) expect(reply.block + reply.words).not.toMatch(new RegExp(`${card}(?![a-z])`));
    expect(new Set(cards).size).toBe(14);
    if (!reply.can) break;
    reply = ask({ action: some(played(reply.game.deal)!), state: JSON.parse(JSON.stringify(reply.game)) as Session })!;
  }
  expect(reply.words).toContain("Playing on from step");
  if (!reply.can) {
    const end = readTable(reply.block);
    if (!end.drill) expect(end.hand.frames.at(-1)!.pot).toBe(0);
  }
}, 20_000);
test("a 2–7 hand is played on from a betting step with its current hand", () => {
  const block = `kind: poker.table
game 27
seat A 500 AsKdQh2c3d
seat B 500
street deal "A:p5 B:p10 A:c B:k"
street draw1 deal="A:4:5s B:0"`;
  const table = readTable(block);
  if (table.drill) throw Error();
  const step = table.hand.frames.length - 1;
  const spot = spotAt(table.hand, step)!;
  expect(spot).toMatchObject({ game: "27", names: ["A", "B"], hand: ["As", "Kd", "Qh", "5s", "3d"], start: { street: 1, paid: [0, 0], pot: 20, acted: 0 } });
  const reply = ask({ action: "from", block, step })!;
  expect(reply.game.game).toBe("27");
  expect(reply.game.deal.cards.slice(0, 5)).toEqual(["As", "Kd", "Qh", "5s", "3d"]);
  expect(reply.game.deal.cards).toHaveLength(30);
  expect(new Set(reply.game.deal.cards).size).toBe(30);
  const known = new Set(["As", "Kd", "Qh", "5s", "3d"]);
  if (!/opponent showed/.test(reply.words)) for (const card of reply.game.deal.cards) if (!known.has(card)) expect(reply.block + reply.words).not.toMatch(new RegExp(`${card}(?![a-z])`));
  const saved = JSON.parse(JSON.stringify(reply.game)) as Session;
  expect(ask({ action: "resume", state: saved })!.game.deal.cards).toEqual(reply.game.deal.cards);
  expect(ask({ action: "resume", state: { ...saved, deal: { ...saved.deal, cards: saved.deal.cards.slice(0, 10) } } })).toBeNull();
});
test("a long 2–7 hand with a combined ante still has steps to play on from", () => {
  const block = `kind: poker.table
game 27
ante 5
seat P1 500 2c2d2h2s3c
seat P2 500 3d3h3s4c4d
seat P3 500 4h4s5c5d5h
seat P4 500 5s6c6d6h6s
seat P5 500 7c7d7h7s8c
seat P6 500 8d8h8s9c9d
seat P7 500 9h9sTcTdTh
seat P8 500 TsJcJdJhJs
street deal "P1:a40 P2:p5 P3:p10 P4:c P5:c P6:c P7:c P8:c P1:c P2:c P3:k"
street draw1 "P2:b10 P3:c P4:c P5:c P6:c P7:c P8:c P1:c" deal="P1:0 P2:0 P3:0 P4:0 P5:0 P6:0 P7:0 P8:0"
street draw2 "P2:f P3:f P4:f P5:f P6:f P7:f P8:k P1:k" deal="P1:0 P2:0 P3:0 P4:0 P5:0 P6:0 P7:0 P8:0"
street draw3 "P8:k P1:k" deal="P1:0 P8:0"
street show "P1:w200"`;
  const table = readTable(block);
  if (table.drill) throw Error();
  expect(table.hand.frames[0]!.seats.map(({ stack }) => stack)).toEqual(Array(8).fill(500));
  const playable = table.hand.frames.flatMap((_, step) => {
    const spot = spotAt(table.hand, step);
    return spot ? [{ step, spot }] : [];
  });
  expect(playable).toHaveLength(1);
  const [{ step, spot }] = playable as [typeof playable[number]];
  expect(spot).toMatchObject({ game: "27", names: ["P8", "P1"], ante: 5, start: { stack: 500, pot: 200 } });
  const reply = ask({ action: "from", block, step })!;
  expect(reply.can).toBeTruthy();
  const shown = readTable(reply.block);
  if (shown.drill) throw Error();
  expect(shown.hand.frames[0]!.seats.map(({ stack }) => stack)).toEqual(Array(8).fill(500));
});

test("a 2–7 spot is refused when known folded cards leave too few unseen cards", () => {
  const cards = deck.slice(0, 20);
  const block = (known: string[]) => {
    const rows = ["A", "B", "C", "D", "E"].map((id) => {
      const at = known.indexOf(id);
      return `seat ${id} 500${at < 0 ? "" : " " + cards.slice(at * 5, at * 5 + 5).join("")}`;
    });
    return `kind: poker.table\ngame 27\n${rows.join("\n")}\nstreet deal "B:p5 C:p10 D:f E:f A:f"`;
  };
  const spot = (known: string[]) => {
    const table = readTable(block(known));
    if (table.drill) throw Error();
    return spotAt(table.hand, table.hand.frames.length - 1);
  };
  expect(spot(["B", "D", "E"])).toBeDefined();
  expect(spot(["B", "D", "E", "A"])).toBeUndefined();
});
test("a partial Stud street still finds the player facing a bet or bring-in", () => {
  const bringIn = `kind: poker.table
game stud
seat A 500 AsKdQh
seat B 500 ????6c
street third "A:a2 B:a2 B:p4"`;
  const bringTable = readTable(bringIn);
  if (bringTable.drill) throw Error();
  const bringStep = bringTable.hand.frames.findIndex((frame) => frame.action === "B · Posts 4");
  expect(spotAt(bringTable.hand, bringStep)).toMatchObject({ names: ["A", "B"], start: { toAct: 0, acted: 1 } });
  const bet = `kind: poker.table
game stud
seat A 500 AsKdQh
seat B 500 ????6c
street third "A:a2 B:a2 B:p4 A:c"
street fourth "A:b10" deal="A:5s B:7c"`;
  const betTable = readTable(bet);
  if (betTable.drill) throw Error();
  const betStep = betTable.hand.frames.length - 1;
  expect(spotAt(betTable.hand, betStep)).toMatchObject({ names: ["A", "B"], start: { street: 1, toAct: 1, acted: 1 } });
});
test("2–7 checks the button order and never redeals a discarded card", () => {
  const bad = `kind: poker.table
game 27
seat Hero 500 AsKdQh2c3d
seat Villain 500
street deal "Villain:p5 Hero:p10 Villain:c"`;
  const badTable = readTable(bad);
  if (badTable.drill) throw Error();
  expect(spotAt(badTable.hand, badTable.hand.frames.length - 1)).toBeUndefined();
  const block = `kind: poker.table
game 27
seat A 500 AsKdQh2c3d
seat B 500
street deal "A:p5 B:p10 A:c B:k"
street draw1 deal="A:4:5s B:0"`;
  const table = readTable(block);
  if (table.drill) throw Error();
  const step = table.hand.frames.length - 1;
  const spot = spotAt(table.hand, step)!;
  expect(spot.hand).toEqual(["As", "Kd", "Qh", "5s", "3d"]);
  expect(spot.shown).toContain("2c");
  const reply = ask({ action: "from", block, step })!;
  expect(reply.game.deal.cards).not.toContain("2c");
  expect(reply.game.deal.cards.slice(0, 5)).toEqual(["As", "Kd", "Qh", "5s", "3d"]);
});
test("a lesson continuation can take a move back and retry it", () => {
  const first = ask({ action: "from", block: three, step: 11 })!;
  const move = first.can!.call ? "c" : "k";
  const played = ask({ action: move, state: JSON.parse(JSON.stringify(first.game)) })!;
  const back = ask({ action: "back", state: JSON.parse(JSON.stringify(played.game)) })!;
  expect(back.game.isTaken).toBe(true);
  expect(back.game.hands).toBe(first.game.hands);
  expect(back.game.won).toBe(first.game.won);
  expect(back.game.deal.cards).toEqual(first.game.deal.cards);
  expect(back.game.deal.log).toEqual([]);
  expect(back.block).toBe(first.block);
  const retry = ask({ action: move, state: JSON.parse(JSON.stringify(back.game)) })!;
  expect(retry.game.deal.log).toEqual([move]);
});
test("a save of another hand, or one that was changed, is refused", () => {
  const { game } = ask({ action: "from", block: three, step: 12 })!;
  expect(ask({ action: "resume", state: game })!.game).toEqual(game);
  expect(ask({ action: "resume", state: { ...game, from: { block: three, step: 5 } } })).toBeNull();
  expect(ask({ action: "resume", state: { ...game, deal: { ...game.deal, isButton: false } } })).toBeNull();
});

test("a decision taken back: the same cards from there, and the hand doesn't count", () => {
  const first = ask({ action: "deal" })!;
  expect(first.canTakeBack).toBe(false);
  expect(ask({ action: "back", state: first.game })).toBeNull();
  const folded = ask({ action: "f", state: first.game })!;
  expect(folded.game).toMatchObject({ won: -1, hands: 1 });
  const back = ask({ action: "back", state: folded.game })!;
  expect(back.game).toMatchObject({ won: 0, hands: 0, past: [], decisions: [], isTaken: true, deal: first.game.deal });
  expect(back.block).toBe(first.block);
  const again = ask({ action: "f", state: back.game })!;
  expect(again.game).toMatchObject({ won: 0, hands: 0 });
  expect(again.result).toContain("It isn't counted");
  expect(ask({ action: "next", state: again.game })!.game.isTaken).toBeUndefined();
});
test("a table that begins with chips in the pot isn't played on from", () => {
  const block = 'kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2"';
  expect(at(block, 3)).toBeDefined();
  expect(at(block.replace("\n", "\npot 40\n"), 3)).toBeUndefined();
});
