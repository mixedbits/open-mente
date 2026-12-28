import { expect, test } from "vitest";
import { deck } from "./equity.ts";
import { observe, tendencies, type Counts, type Reads } from "./levels.ts";
import { beginner, decide, values } from "./opponent.ts";
import { coach, practice, restore, type Session } from "./practice.ts";
import { handOf, played, type Deal } from "./rules.ts";
import { hasSolver, type Solved } from "./solver.ts";
import { sampleSolution, solverPlay, solverSpot } from "./solver-play.ts";
import { STREET_SOLVE_LIMIT_MS } from "./solver-limits.ts";

function deal(log = "", cards = "7c 2d Ah Ad Ac 3s 4h Jd As"): Deal {
  return { game: "holdem", isButton: true, cards: cards.split(" "), log: log ? log.split(" ") : [] };
}
const session = (d = deal()): Session => ({
  game: "holdem",
  deal: d,
  session: "s",
  dealt: 1,
  hands: 0,
  won: 0,
  decisions: [],
  past: [],
});
function view(d: Deal) {
  const state = played(d)!;
  const seat = state.toAct!;
  return { state, seat, hand: handOf(d, state, seat), thrown: [] };
}
const random = () => 0.4;
const reads = (stats: Partial<Counts>): Reads => {
  const counts = { leads: 0, bets: 0, faced: 0, folds: 0, ...stats };
  return { pre: counts, post: counts };
};

test("level changes preserve the current hand, start with Standard and survive a new session without old reads", async () => {
  const before = session();
  expect(restore(before).level).toBeUndefined();
  const a = (await practice({ action: "level", state: before, value: "adaptive" }))!;
  expect(a.game).toEqual({ ...before, level: "adaptive" });
  const saved = JSON.parse(JSON.stringify(a.game));
  expect((await practice({ action: "resume", state: saved }))?.game).toEqual(a.game);
  const next = (await practice({ action: "new", state: { ...saved, reads: reads({ faced: 4 }) } }))!;
  expect(next.game.level).toBe("adaptive");
  expect(next.game.reads).toBeUndefined();
  expect(next.game.session).not.toBe(before.session);
  expect(await practice({ action: "level", state: before, value: "constructor" })).toBeNull();
  for (const bad of [
    { level: "harder" },
    { method: "chart" },
    { level: "gto", method: "constructor" },
    { reads: reads({ folds: 3, faced: 2 }) },
    { reads: reads({ bets: 1.5 }) },
    { reads: reads({ leads: 1001 }) },
    { reads: { pre: {} } },
  ]) {
    expect(() => restore({ ...before, ...bad })).toThrow();
  }
});

test("only completed, counted hands contribute once, when leaving the table for another hand", async () => {
  const before = session(deal("r5 c b5"));
  const ended = (await practice({ action: "f", state: before }))!.game;
  expect(ended.reads).toBeUndefined();
  const next = (await practice({ action: "next", state: ended }))!.game;
  expect(next.reads).toEqual({
    pre: { faced: 0, folds: 0, leads: 1, bets: 1 },
    post: { faced: 1, folds: 1, leads: 0, bets: 0 },
  });
  expect((await practice({ action: "resume", state: next }))!.game.reads).toEqual(next.reads);
  const again = (await practice({ action: "back", state: ended }))!.game;
  const replay = (await practice({ action: "f", state: again }))!.game;
  expect((await practice({ action: "next", state: replay }))!.game.reads).toBeUndefined();
  expect((await practice({ action: "stakes", value: { depth: 0.5, times: 1 }, state: ended }))!.game.reads).toEqual(
    next.reads,
  );
  const max = reads({ faced: 1000, folds: 1000 });
  const updated = observe(max, played(ended.deal)!.moves);
  expect(updated.post.faced).toBe(501);
  expect(max.post.faced).toBe(1000);
  expect(tendencies(next.reads!.post).folding).toBeLessThan(0.05);
});

test("a profitable bluff against frequent folds becomes a check against a caller", () => {
  const v = view(deal("c k k k k k", "2s 3d 2c 3s Kc Qd 8h Td 6d"));
  const folds = reads({ faced: 80, folds: 80 }),
    calls = reads({ faced: 80 });
  const bet = decide(v, random, false, folds);
  const ev = values(v, false, folds);
  expect(bet).toMatch(/^b/);
  expect(ev.find((o) => o.move === bet)!.ev).toBeGreaterThan(ev.find((o) => o.move === "k")!.ev);
  expect(decide(v, random, false, calls)).toBe("k");
  expect(decide(v, random, true, folds)).toBe("k");
  expect(
    values(v, false, calls)
      .filter((o) => o.move !== "k")
      .every((o) => o.ev < 0),
  ).toBe(true);
});

test("a bluff catcher calls habitual aggression but folds against a passive bettor", () => {
  const v = view(deal("r5 c k k k k b10", "8s 3d 2c 3s Kc Qd 8h Td 6d"));
  expect(decide(v, random, false, reads({ leads: 80, bets: 80 }))).toBe("c");
  expect(decide(v, random, false, reads({ leads: 80 }))).toBe("f");
});

test("the beginner and the unadjusted chart play pocket aces differently, even after resume", async () => {
  const v = view(deal("r5"));
  expect(beginner(v, random)).toBe("c");
  const game = { ...session(), level: "gto", reads: reads({ faced: 50, folds: 50 }) };
  const r = (await practice({ action: "r5", state: game }))!;
  expect(r.game.deal.log).toEqual(["r5", "r20"]);
  expect(r.game.method).toBe("chart");
  expect(restore(r.game)).toEqual(r.game);
  expect(r.words + r.block).not.toMatch(/Ah|Ad/);
  expect(r.solve).toEqual([{ street: 0, method: "chart" }]);
  expect((await practice({ action: "back", state: r.game }))!.game.method).toBeUndefined();
});

test("a solver mix preserves bluffs, rejects invalid prices, stale results, unsupported raises and weak solves", async () => {
  const v = view(deal("c k k k k k"));
  const result: Solved = {
    street: 3,
    rare: 1,
    off: 0.1,
    pot: 4,
    moves: [
      { move: "k", often: 0.8, all: 0.6, worth: 1.2 },
      { move: "b2", often: 0.2, all: 0.4, worth: 1.2 },
    ],
  };
  expect(sampleSolution(v.state, result, random, false)).toBe("k");
  expect(sampleSolution(v.state, result, () => 0.81, false)).toBe("b2");
  expect(sampleSolution(v.state, result, random, true)).toBeUndefined();
  for (const bad of [
    { off: 6 },
    { rare: 0.05 },
    { pot: 7 },
    { street: 2 },
    ...["r2", "b1", "b199", "c", "f"].map((move) => ({ moves: [{ ...result.moves[0]!, move, often: 1 }] })),
    { moves: result.moves.slice(0, 1) },
  ]) {
    expect(sampleSolution(v.state, { ...result, ...bad }, random, false)).toBeUndefined();
  }
  const t = performance.now() + 4200;
  let limit = 0;
  const live = await solverPlay(v, () => 0.95, false, t, {
    ask: async (_question, time) => {
      limit = time;
      return { solved: result };
    },
  });
  expect(live).toEqual({ move: "b2", method: "solver" });
  expect(limit).toBe(STREET_SOLVE_LIMIT_MS[3]);
  const fallback = await solverPlay(v, random, false, t, { ask: async () => ({ reason: "timeout" }) });
  expect(fallback).toEqual({ move: decide(v, random), method: "estimate", reason: "timeout" });
  expect((await solverPlay(v, random, false, 0, { ask: async () => ({ solved: result }) })).method).toBe("estimate");
  let called = false;
  const calm = await solverPlay(v, random, true, t, {
    ask: async () => {
      called = true;
      return { reason: "no_solver" };
    },
  });
  expect(calm.method).toBe("estimate");
  expect(calm.reason).toBe("calm");
  expect(called).toBe(false);
  expect(await solverPlay(v, random, false, 0, { ask: async () => ({ solved: result }) })).toMatchObject({ method: "estimate", reason: "budget" });
});

test("the turn solve starts with both public ranges before current bets, without either private hand in their construction", () => {
  const log = "r5 c k b6 c k b12";
  const a = view(deal(log));
  const b = view(deal(log, "Kc Ks Ah Ad Ac 3s 4h Jd Qd"));
  const c = view(deal(log, "Kc Ks 5s 6s Ac 3s 4h Jd Qd"));
  const q = solverSpot(a);
  expect(q).toEqual(solverSpot(b));
  expect(q).toMatchObject({ board: ["Ac", "3s", "4h", "Jd"], pot: 22, stack: 189, hand: "AhAd", moves: [["k", "b12"]] });
  expect({ ...q, hand: "5s6s" }).toEqual(solverSpot(c));
  expect({ ...q, moves: [[]] }).toEqual(solverSpot(view(deal("r5 c k b6 c"))));
});

test.runIf(hasSolver())(
  "a real native river solve reaches the practice table",
  async () => {
    const state = { ...session(deal("c k k k k k k", "7c 2h Js Jd 2c 7d Jh 3s 4h")), level: "gto" };
    const reply = (await practice({ action: "b3", state }))!;
    expect(reply.game.method).toBe("solver");
    expect(played(reply.game.deal)).toBeDefined();
    expect(reply.game.deal.log.at(-1)).toMatch(/^c|^r/);
  },
  6000,
);

test("a reply with no opponent move does not carry the previous method", async () => {
  const state = { ...session(deal("r5 c k k k k b10")), level: "gto" as const, method: "solver" as const };
  const reply = (await practice({ action: "c", state }))!;
  expect(reply.game.method).toBeUndefined();
  expect(reply.game.deal.log.at(-1)).toBe("c");
});

test("Adaptive learns from lesson retries without counting scripted moves", async () => {
  const block = 'kind: poker.table\nseat A 200 AsKd\nseat B 200\nstreet pre "A:p1 B:p2 A:r5 B:r20 A:f"';
  const at = (await practice({ action: "from", block, step: 5 }))!;
  const ended = (await practice({ action: "f", state: { ...at.game, level: "adaptive" } }))!;
  const again = (await practice({ action: "next", state: ended.game }))!;
  expect(again.game.reads?.pre).toEqual({ faced: 1, folds: 1, leads: 0, bets: 0 });
});

test("the other games have the levels too, but for GTO study, and learn from the learner's bets and folds in that game alone", async () => {
  const draws: Deal = { game: "27", isButton: false, cards: deck.slice(0, 40), log: ["r20", "c"] };
  const before: Session = { ...session(draws), game: "27" };
  expect(await practice({ action: "level", state: before, value: "gto" })).toBeNull();
  const adaptive = (await practice({ action: "level", state: before, value: "adaptive" }))!.game;
  expect(adaptive.level).toBe("adaptive");
  // Omaha Hi/Lo keeps the first opponent, which uses no reads.
  const omaha8: Session = { ...before, game: "omaha8", deal: { game: "omaha8", isButton: true, cards: deck.slice(0, 13), log: [] } };
  expect(await practice({ action: "level", state: omaha8, value: "adaptive" })).toBeNull();
  expect((await practice({ action: "level", state: omaha8, value: "beginner" }))!.game.level).toBe("beginner");
  const moves = played({ ...draws, isButton: true, log: ["r20", "c", "d", "d5", "k", "b10", "f"] })!.moves;
  // Neither draw counts as a bet passed up.
  expect(observe(undefined, moves)).toEqual({ pre: { faced: 0, folds: 0, leads: 1, bets: 1 }, post: { faced: 0, folds: 0, leads: 1, bets: 1 } });
  const ended: Session = { ...adaptive, deal: { ...draws, log: ["r20", "f"] }, hands: 1, won: -10 };
  const next = (await practice({ action: "next", state: ended }))!.game;
  expect(next.reads?.pre).toMatchObject({ faced: 1, folds: 1 });
  const other = (await practice({ action: "game", value: "omaha", state: { ...ended, reads: next.reads } }))!.game;
  expect(other.deal.game).toBe("omaha");
  expect(other.reads).toBeUndefined();
}, 20_000);

test("outside Hold’em the coach says what a call is worth with the bets to come", () => {
  const own = "9c 9d Kh Ks Ac".split(" ");
  const state = played({ game: "27", isButton: false, cards: [...own, ...deck.filter((card) => !own.includes(card))].slice(0, 40), log: ["r20"] })!;
  const { said, short } = coach({ seat: 0, hand: own, thrown: [], state }, "c");
  expect(said).toMatch(/if nobody bets again\. With the bets to come, by our estimate, it (gains|loses|about breaks even)/);
  expect(said.length).toBeLessThanOrEqual(400);
  expect(short.length).toBeLessThanOrEqual(80);
});
