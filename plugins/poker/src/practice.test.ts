import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { codeOf } from "./code.ts";
import { sizesOf } from "./games.ts";
import { deck, equity } from "./equity.ts";
import { legal, netOf, played, type Deal, type State } from "./rules.ts";
import { decide, shares } from "./opponent.ts";
import { coach, practice, restore, seen, type Session } from "./practice.ts";
import { presentation, readTable } from "./table.ts";

const cards = "As Kd 7c 2h Qs Js 3d 4c Ts".split(" ");
const dealt = (log: string, more: Partial<Deal> = {}): Deal => ({ game: "holdem", isButton: true, cards, log: log ? log.split(" ") : [], ...more });
const game = (deal: Deal): Session => ({ deal, game: "holdem", session: "s1", dealt: 1, won: 0, hands: 0, past: [], decisions: [] });
const view = (state: State | undefined, hand: string[]) => ({ seat: 0 as const, hand, thrown: [], state: state! });
const half = () => 0.5;

test("the button acts first before the flop and last after it", () => {
  expect(played(dealt(""))).toMatchObject({ toAct: 0, pot: 3 });
  expect(played(dealt("c k"))).toMatchObject({ toAct: 1, street: 1, pot: 4, board: ["Qs", "Js", "3d"] });
  expect(played(dealt("", { isButton: false }))!.toAct).toBe(1);
});
test("a raise adds at least what the last one did, or is all in", () => {
  expect(legal(played(dealt("r6"))!)).toEqual({ call: 4, raise: { min: 10, max: 200 } });
  expect(legal(played(dealt("r150"))!)!.raise).toEqual({ min: 200, max: 200 });
  expect(legal(played(dealt("r200"))!)).toEqual({ call: 198 });
});
test.each(["k", "f f", "r3", "r201", "b6", "c k c", "r200 r201", "c k k k k k k k k"])("a move that can't be made: %s", (log) => {
  expect(played(dealt(log))).toBeUndefined();
});
test("all in, the rest of the board comes and the pot is paid", () => {
  const end = played(dealt("r200 c"))!;
  expect(end).toMatchObject({ street: 3, pot: 400, end: { isShown: true, won: [400, 0] } });
  expect(netOf(end)).toBe(200);
  expect(netOf(played(dealt("r200 c", { cards: "2c 3c 2d 3h Ts Js Qs Ks As".split(" ") }))!)).toBe(0);
  expect(netOf(played(dealt("r6 f"))!)).toBe(2);
});

test("on the river the share against any two cards is the exact one", () => {
  const state = played(dealt("c k k k k k k"))!;
  const exact = equity("holdem", "AsKd,????", state.board.join(""), "")!;
  expect(exact.method).toBe("exact");
  expect(shares({ seat: 0, hand: ["As", "Kd"], thrown: [], state }).any).toBeCloseTo(exact.shares[0]!, 10);
});
test("betting makes strong hands likelier", () => {
  const share = (log: string) => shares({ seat: 0, hand: ["8h", "8c"], thrown: [], state: played(dealt(log, { cards: ["8h", "8c", ...cards.slice(2)] }))! }).likely;
  expect(share("c k b4 c b12")).toBeLessThan(share("c k k k k") - 0.1);
});
test("the opponent keeps strong hands, gives up weak ones, and makes moves that can be made", () => {
  const facing = (hand: string[], log: string) => {
    const state = played(dealt(log, { cards: ["9c", "4d", ...hand, ...cards.slice(4)] }))!;
    return decide({ seat: 1, hand, thrown: [], state }, half);
  };
  expect(facing(["Ah", "Ad"], "r200")).toBe("c");
  expect(facing(["7c", "2h"], "r200")).toBe("f");
  expect(facing(["Ah", "Kh"], "c k k k k k")).toMatch(/^k|^b\d+/);
});
test("the opponent is told nothing of the learner's cards", () => {
  // `decide` is given its own hand and the state of play: that is the same whatever the learner holds and whatever comes next.
  const other = [..."9h 9d".split(" "), ...cards.slice(2, 7), "5h", "6h"];
  expect(played(dealt("r6 c", { cards: other }))).toEqual(played(dealt("r6 c")));
});

test("cards not yet seen change nothing the learner or the tutor is shown", () => {
  for (const log of ["", "r6 c", "r6 c b8 c", "r6 c b8 r30 c k", "r6 f", "r6 c b8 f"]) {
    const state = played(dealt(log))!;
    const known = [...cards.slice(0, 2), ...state.board];
    const rest = deck.filter((card) => !known.includes(card)).reverse();
    const swapped = cards.map((card) => (known.includes(card) ? card : rest.pop()!));
    expect(swapped).not.toEqual(cards);
    expect(seen(game(dealt(log, { cards: swapped })))).toEqual(seen(game(dealt(log))));
  }
  expect(seen(game(dealt("r6 c b8 f"))).words).not.toMatch(/7c|2h|4c|Ts/);
  expect(seen(game(dealt("r200 c"))).words).toContain("The opponent showed 7c 2h.");
});
test("while a bet is faced, the tutor is told that the share it hears of belongs to the decision before", () => {
  const said = "Your share was about 54%.";
  expect(seen({ ...game(dealt("r6 c b8")), said }).words).toContain(`Said of the decision before this one, whose share is another: ${said}`);
  expect(seen({ ...game(dealt("r200 c")), said }).words).toContain(`Said of the last decision: ${said}`);
});
test("every table that is played can be drawn, with its chips", () => {
  for (const log of ["", "c k", "r6 f", "r6 c b8 r30 f", "r200 c", "r200 f", "c k k k k k k k", "c k k b10 r198 c"]) {
    const { block, steps, pot, result } = seen(game(dealt(log)));
    const table = readTable(block);
    if (table.drill) throw Error();
    expect(table.hand.frames).toHaveLength(steps);
    const last = table.hand.frames.at(-1)!;
    expect(last.pot).toBe(result ? 0 : pot);
    if (result) expect(last.seats[0]!.stack - 200).toBe(netOf(played(dealt(log))!));
  }
});
test("the button is drawn beside whoever has it", () => {
  const table = readTable(seen(game(dealt("", { isButton: false, log: ["c"] }))).block);
  if (table.drill) throw Error();
  const { svg } = presentation(table.hand, 0).still;
  expect(svg).toContain("Opponent (dealer)");
  expect(svg).not.toContain("You (dealer)");
  const yours = readTable(seen(game(dealt(""))).block);
  if (yours.drill) throw Error();
  const mine = presentation(yours.hand, 0).still.svg;
  expect(mine).toContain("You (dealer)");
  expect(svg.indexOf(">D</text>")).toBeGreaterThan(mine.indexOf(">D</text>"));
});

test("the coach gives the price, the share and what a call is worth, and no best move", () => {
  const { said } = coach(view(played(dealt("c k k k k k b4", { isButton: false, log: "c k k k k k k b4".split(" ") }))!, ["As", "Kd"]), "f");
  expect(said).toMatch(/^Pot odds: 4 to win 8, so a call needs 33%\. Your share was about \d+% against the hands that fit its betting, \d+% against any two cards\. A call (gains|loses|about breaks)/);
  expect(said).not.toMatch(/best|should|nobody bets/);
  expect(coach(view(played(dealt("r200", { isButton: false }))!, ["7c", "2h"]), "c").said).not.toContain("nobody bets");
  expect(coach(view(played(dealt(""))!, ["As", "Kd"]), "c").said).toMatch(/needs 25%.*against any two cards\. Calling gains about 2 chips on average, if nobody bets again\.$/);
});

test("a call that loses all it costs doesn't break even, however small it is beside the pot", () => {
  const state = played({ game: "holdem", isButton: false, cards: "3h 2d 9c 9d 5c 6s Th Jd Kc".split(" "), log: "r60 c b132 c k k b8".split(" ") })!;
  expect(coach(view(state, ["3h", "2d"]), "c").said).toMatch(/Calling loses about 7 chips on average\.$/);
});

const ask = (data: object) => answer({ id: 1, method: "ask", kind: "table", data: data as never }) as Awaited<ReturnType<typeof practice>>;
test("a session: dealt, played, kept, and gone on with", () => {
  let reply = ask({ action: "deal" })!;
  expect(reply.can).toMatchObject({ call: 1 });
  expect(ask({ action: "next", state: reply.game })).toBeNull();
  expect(ask({ action: "k", state: reply.game })).toBeNull();
  reply = ask({ action: "f", state: reply.game })!;
  expect(reply.game).toMatchObject({ won: -1, hands: 1 });
  expect(reply.result).toBe("You fold. You lose 1 chip.");
  expect(reply.words).toContain("Last hands,");
  expect(ask({ action: "c", state: reply.game })).toBeNull();
  const kept = JSON.parse(JSON.stringify(reply.game)) as Session;
  expect(ask({ action: "resume", state: kept })!.game).toEqual(reply.game);
  const next = ask({ action: "next", state: kept })!;
  expect(next.isButton).toBe(false);
  expect(next.game.won).toBeGreaterThanOrEqual(-1);
});
test("a save that isn't one is refused", () => {
  const good = game(dealt(""));
  expect(restore(good)).toEqual(good);
  for (const bad of [null, {}, { ...good, deal: null }, { ...good, won: "1" }, { ...good, past: Array(9).fill("") }, game(dealt("r3")), game(dealt("r6")), game(dealt("", { cards: Array(9).fill("As") })), game(dealt("", { cards: cards.slice(1) })), { ...good, said: "x".repeat(500) }])
    expect(() => restore(bad)).toThrow();
});

test("a hand's code gives back its table, and nothing that wasn't seen", () => {
  for (const log of ["", "c k", "r6 f", "r6 c b8 r30 f", "r200 c", "c k k k k k k k"]) {
    for (const isButton of [true, false]) {
      const { block } = seen(game(dealt(log, { isButton: isButton || log.startsWith("r6 f"), log: log.split(" ").filter(Boolean) })));
      const code = codeOf(block);
      const given = readTable(`kind: poker.table\ntitle: Texas Hold’em\nhand: ${code}`);
      const whole = readTable(block);
      expect(given).toEqual(whole);
      expect(code.length).toBeLessThan(block.length / 2);
    }
  }
  expect(codeOf(seen(game(dealt("r6 c b8 f"))).block)).toBe("holdem;200;AsKd;-;/Yp1.Op2.Yr6.Oc;QsJs3d/Ob8.Yf.Ou8.Ow12");
});
test.each(["", "holdem", "holdem;200;AsKd;-", "constructor;200;AsKd;-;/", "holdem;200;AsKd;-;/Yp1 Op2", "holdem;200;AsKd;-;/Yp1/x", 'holdem;200;AsKd;-;"/Yp1', "holdem;200;AsKd;-;/;/;/;/;/", "holdem;200;AsKd;As9d;/Yp1", "x".repeat(700)])("a code that isn't one is refused: %s", (code) => {
  expect(() => readTable(`kind: poker.table\nhand: ${code || "-"}`)).toThrow();
});
test("other stakes come with the next hand, or at once in one not begun, and every sum goes by them", () => {
  // The new hand is dealt to the opponent's button: it can fold before the first learner decision, which ends the hand.
  let reply = ask({ action: "stakes", state: ask({ action: "deal" })!.game, value: { times: 5, depth: 0.5 } })!;
  expect(reply.game).toMatchObject({ dealt: 1, stakes: { times: 5, depth: 0.5 }, deal: { stakes: { times: 5, depth: 0.5 } } });
  expect(reply.words).toContain("blinds 5 and 10, 500 each");
  expect(reply.block).toContain("seat You 500");
  while (!reply.finished) reply = ask({ action: reply.can!.call ? "f" : "k", state: reply.game })!;
  expect(reply.finished).toMatchObject({ n: 1, net: reply.game.won });
  reply = ask({ action: "stakes", state: reply.game, value: { times: 1, depth: 1 } })!;
  expect(reply.game).toMatchObject({ dealt: 2 });
  expect(reply.game.stakes ?? reply.game.deal.stakes).toBeUndefined();
  expect(ask({ action: "stakes", state: reply.game, value: { times: 3, depth: 1 } })).toBeNull();
  expect(ask({ action: "stakes", state: reply.game, value: null })).toBeNull();
  // Fewer chips than usual would leave a fixed-limit hand all in.
  expect(sizesOf("stud8", { times: 2, depth: 0.2 })).toEqual({ stack: 1000, forced: [4, 8], bets: [20, 20, 40, 40, 40] });
});
test("a new session starts its count and its hands again, with the same game and stakes", () => {
  const before = ask({ action: "stakes", state: ask({ action: "deal" })!.game, value: { times: 2, depth: 1 } })!.game;
  const over = ask({ action: "new", state: { ...before, won: 40, hands: 3, dealt: 4 } })!.game;
  expect(over).toMatchObject({ won: 0, hands: 0, dealt: 1, past: [], stakes: { times: 2, depth: 1 } });
  expect(over.session).not.toBe(before.session);
});
test("the tutor's words keep whole codes, the oldest hand left out first", () => {
  const code = codeOf(seen(game(dealt("r200 c"))).block);
  const past = Array.from({ length: 4 }, (_, i) => `${i} ${"x".repeat(230)} hand: ${code}${";".padEnd(300, "a")}!`);
  const { words } = seen({ ...game(dealt("")), past });
  expect(words.length).toBeLessThanOrEqual(2000);
  expect(words.endsWith("a!")).toBe(true);
  expect(words).not.toContain(past[0]);
});
test("the tutor is told to copy a code only when a past hand has one, and gets the open table block", () => {
  const told = (past: string[]) => seen({ ...game(dealt("")), past }).words;
  expect(told(["As Kd: +2. pre: c, share 60%."])).not.toContain("two rows: kind: poker.table");
  expect(told(["As Kd: +2. pre: c, share 60%."])).toContain("The table now, as a poker.table block");
  expect(told(["As Kd: +2.", "Qh 8c: +4. hand: holdem;200;Qh8c;-;/Yp1.Op2.Yf.Ow3"])).toContain("two rows: kind: poker.table");
});
