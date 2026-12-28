import { expect, test } from "vitest";
import { answer } from "./answer.ts";
import { replayedActions } from "./multiway.ts";
import { readTable } from "./table.ts";

const threeVisible = `kind: poker.table
seat A 200 AsKd
seat B 200 QsQd
seat C 200 Ts9s
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:b4" cards=2c7dJh`;

const fourWithHidden = `kind: poker.table
seat A 200 AsKd
seat B 200
seat C 200
seat D 200 Ts9s
street pre "B:p1 C:p2 D:c A:c B:c C:k"
street flop "B:b4 C:f D:c A:c" cards=2c7dJh
street turn "B:b8" cards=4d`;

const tool = (name: string, args: Record<string, string | number>) =>
  answer({ id: 1, method: "tool", name, args }) as Record<string, any> | null;

test("three-handed Hold’em flop gives visible made hands, the actor’s price and a labelled estimate", () => {
  const view = tool("decision", { block: threeVisible, step: -1 })!;
  expect(view.seats.map((seat: any) => seat.made)).toEqual(["High card", "One pair", "High card"]);
  expect(view).not.toHaveProperty("actions");
  expect(view.multiway).toMatchObject({
    supported: true,
    game: "holdem",
    players: 3,
    street: "flop",
    actor: "C",
    pot: 10,
    toCall: 4,
    breakEven: 4 / 14,
    potOdds: 4 / 14,
    liveOpponents: 2,
    exact: true,
  });
  const facts = view.multiway;
  expect(facts.estimatedEquity).toBeGreaterThan(0);
  expect(facts.estimatedEquity).toBeLessThan(1);
  expect(facts.uniformEquity).toBe(facts.estimatedEquity);
  expect(facts.estimatedCallEv).toBeCloseTo(facts.estimatedEquity * 14 - 4, 9);
  expect(facts.equityMethod).toContain("exact over");
  expect(facts.trials).toBeGreaterThan(1);
  expect(facts.assumptions).toMatch(/^Exact share/);
  expect(facts.assumptions).not.toMatch(/estimate|labelled/i);
  expect(facts.limitations).not.toContain("labelled estimate");
  expect(facts.limitations).toContain("not a GTO solution");
  expect(facts.limitations).toContain("heads-up");
  // The lesson writer's facts for a multiway table carry the same public facts.
  expect(answer({ id: 1, method: "facts", subject: "poker", place: "lesson", text: threeVisible } as never)).toEqual(view);
  // A tutor asking about the table as it stands gets the visible postflop step, not step 0 preflop.
  expect(answer({ id: 1, method: "facts", subject: "poker", place: "tutor", text: threeVisible } as never)).toEqual(view);
});

test("four-handed Hold’em turn handles a folded seat, hidden opponent ranges and actor pricing", () => {
  const view = tool("decision", { block: fourWithHidden, step: -1 })!;
  expect(view.seats.find((seat: any) => seat.id === "C")).toMatchObject({ folded: true, cards: [] });
  expect(view.seats.find((seat: any) => seat.id === "B")!.cards).toEqual(["??", "??"]);
  expect(view.seats.find((seat: any) => seat.id === "B")).not.toHaveProperty("made");
  expect(view.seats.find((seat: any) => seat.id === "D")!.made).toBe("High card");
  expect(view.multiway).toMatchObject({
    supported: true,
    players: 4,
    street: "turn",
    actor: "D",
    pot: 28,
    toCall: 8,
    breakEven: 8 / 36,
    liveOpponents: 2,
    exact: false,
  });
  expect(view.multiway.estimatedEquity).toBeGreaterThan(0);
  expect(view.multiway.estimatedEquity).toBeLessThan(1);
  expect(view.multiway.assumptions).toContain("This is an estimate");
  expect(view.multiway.assumptions).toContain("1 visible fixed, 1 hidden");
  expect(view.multiway.assumptions).toContain("assumed drawn");
  expect(view.multiway.equityMethod).toContain(`${view.multiway.trials} completed weighted trials`);
  expect(view.multiway.equityMethod).toContain(`${view.multiway.baselineTrials} completed baseline trials`);
  expect(view.multiway.trials).toBeGreaterThan(0);
  expect(view.multiway.baselineTrials).toBeGreaterThan(0);
  // The estimate is deterministic and never names a hidden holding.
  expect(tool("decision", { block: fourWithHidden, step: -1 })).toEqual(view);
  expect(JSON.stringify(view)).not.toContain("best move");
});

test("hidden opponents and future showdown cards never enter earlier multiway facts", () => {
  const hidden = `kind: poker.table
seat A 200 AsKd
seat B 200 QsQd
seat C 200
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:b4" cards=2c7dJh`;
  const base = tool("decision", { block: hidden, step: -1 })!;
  expect(base.multiway.actor).toBe("C");
  expect(base.multiway).not.toHaveProperty("estimatedEquity");
  expect(JSON.stringify(base)).not.toContain("Ts9s");
  const revealed = (cards: string) =>
    hidden.replace('street flop "B:b4"', 'street flop "B:b4 C:c A:c"') + `
street turn "B:k C:k A:k" cards=4d
street river "B:k C:k A:k" cards=5s
street show "B:w18" deal="C:${cards}"`;
  const table = readTable(revealed("AcAd"));
  if (table.drill) throw Error();
  const actionStep = table.hand.frames.findIndex((frame) => frame.actor === "B" && frame.street === "Flop");
  expect(actionStep).toBeGreaterThan(0);
  const first = tool("decision", { block: revealed("AcAd"), step: actionStep })!;
  const second = tool("decision", { block: revealed("KhKs"), step: actionStep })!;
  expect(first).toEqual(base);
  expect(second).toEqual(base);
  expect(JSON.stringify(first)).not.toMatch(/AcAd|KhKs/);
  // A tutor's facts for a complete block keep to the first public postflop step.
  const tutorFacts = answer({ id: 1, method: "facts", subject: "poker", place: "tutor", text: revealed("AcAd") } as never) as Record<string, any>;
  expect(tutorFacts.multiway.supported).toBe(true);
  expect(JSON.stringify(tutorFacts)).not.toMatch(/AcAd|KhKs|4d|5s/);
});

test("uncalled returns restore stacks and top, and an all-in field leaves no invented actor", () => {
  const allInReturn = `kind: poker.table
seat A 10 AsKd
seat B 100
seat C 100
street pre "B:p1 C:p2 A:i10 B:c C:c"
street flop "B:b20 C:f B:u20" cards=2c7dJh`;
  const view = tool("decision", { block: allInReturn, step: -1 })!;
  expect(view.seats).toMatchObject([
    { id: "A", stack: 0, folded: false },
    { id: "B", stack: 90, folded: false },
    { id: "C", stack: 90, folded: true },
  ]);
  expect(view.multiway.supported).toBe(true);
  expect(view.multiway).not.toHaveProperty("actor");
  expect(view.multiway).not.toHaveProperty("liveOpponents");
  expect(view.multiway.assumptions).toContain("No seat is to act");
});

test("a partially known hidden hand keeps its visible card and folded known cards leave the deck", () => {
  const partial = `kind: poker.table
seat A 100 AsKd
seat B 100 7s??
seat C 100
street pre "B:p1 C:p2 A:r6 B:c C:f"
street flop "B:k A:k" cards=2c3d4h
street turn "B:k A:k" cards=5s
street river "B:k" cards=6c`;
  const partialView = tool("decision", { block: partial, step: -1 })!;
  expect(partialView.seats.find((seat: any) => seat.id === "B")!.cards).toEqual(["7s", "??"]);
  expect(partialView.multiway.actor).toBe("A");
  expect(partialView.multiway.exact).toBe(false);
  expect(partialView.multiway.estimatedEquity).toBe(0);
  expect(partialView.multiway.equityMethod).toContain("seeded estimate");

  const folded = `kind: poker.table
seat A 100 AsAd
seat B 100 KsKd
seat C 100 KhQh
street pre "B:p1 C:p2 A:r6 B:c C:f"
street flop "B:k A:k" cards=2c7dJh
street turn "B:k A:k" cards=4d`;
  const foldedView = tool("decision", { block: folded, step: 10 })!;
  expect(foldedView.seats.find((seat: any) => seat.id === "C")).toMatchObject({ folded: true, cards: [] });
  expect(foldedView.multiway).toMatchObject({ exact: true, actor: "B", street: "turn" });
  // Once the known folded Kh is out, only Kc beats the pair of aces: 1 of 42 rivers.
  expect(foldedView.multiway.estimatedEquity).toBeCloseTo(1 / 42, 12);
  expect(foldedView.multiway.trials).toBe(42);
  expect(JSON.stringify(foldedView)).not.toContain("KhQh");
  expect(JSON.stringify(foldedView)).not.toContain("Kh");
});

test("a short all-in call prices only the chips the actor can match", () => {  const short = `kind: poker.table
seat A 200 QsQd
seat B 200 JsJc
seat C 12 AsAd
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:b100" cards=2c7d9h`;
  const view = tool("decision", { block: short, step: -1 })!;
  expect(view.multiway).toMatchObject({
    supported: true,
    actor: "C",
    exact: true,
    toCall: 10,
    contestablePot: 26,
  });
  expect(view.multiway.breakEven).toBeCloseTo(10 / 26, 12);
  expect(view.multiway.potOdds).toBeCloseTo(10 / 26, 12);
  expect(view.multiway.estimatedEquity).toBeGreaterThan(0.7);
  expect(view.multiway.estimatedCallEv).toBeCloseTo(view.multiway.estimatedEquity * 26 - 10, 9);
});

test("side pots split the actor’s return between main and side pots", () => {
  const side = `kind: poker.table
seat A 300 QsQd
seat B 20 AsAd
seat C 300 JsJc
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:b18 C:r100" cards=2c7d9h`;
  const view = tool("decision", { block: side, step: -1 })!;
  expect(view.multiway).toMatchObject({
    supported: true,
    actor: "A",
    exact: true,
    toCall: 100,
    contestablePot: 224,
  });
  expect(view.multiway.pots).toMatchObject([
    { amount: 60, eligible: ["A", "B", "C"] },
    { amount: 164, eligible: ["A", "C"] },
  ]);
  expect(view.multiway.pots[0].actorEquity).toBeCloseTo(0.08748615725359912, 12);
  expect(view.multiway.pots[1].actorEquity).toBeCloseTo(0.8947951273532669, 12);
  expect(view.multiway.breakEven).toBeCloseTo(100 / 224, 12);
  expect(view.multiway.estimatedEquity).toBeCloseTo(
    (0.08748615725359912 * 60 + 0.8947951273532669 * 164) / 224,
    12,
  );
  expect(view.multiway.estimatedCallEv).toBeCloseTo(52, 0);
  expect(view.multiway.estimatedCallEv).toBeCloseTo(view.multiway.estimatedEquity * 224 - 100, 9);
});

test("hidden ranges use replayed action sizes, pots, raises and all-in actions", () => {
  const allIn = `kind: poker.table
seat A 100 AsKd
seat B 100
seat C 100 Ts9s
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:i98" cards=2c7dJh`;
  const view = tool("decision", { block: allIn, step: -1 })!;
  expect(view.multiway).toMatchObject({ supported: true, actor: "C", toCall: 98, exact: false });
  expect(view.multiway.estimatedEquity).toBeGreaterThan(0);
  expect(view.multiway.estimatedEquity).toBeLessThan(1);
  expect(view.multiway.equityMethod).toContain("seeded estimate");
  expect(JSON.stringify(view)).not.toContain("QsQd");

  const raises = `kind: poker.table
seat A 100 AsKd
seat B 100
seat C 100 Ts9s
street pre "B:p1 C:p2 A:r6 B:r18 C:i98"`;
  const actions = replayedActions(raises)!;
  expect(actions.map((action) => [action.seat, action.move, action.raises])).toEqual([
    ["A", "r", 0],
    ["B", "r", 1],
    ["C", "r", 2],
  ]);
  expect(actions[0]!.size).toBeCloseTo(4 / 5, 12);
  expect(actions[1]!.size).toBeCloseTo(12 / 14, 12);
  expect(actions[2]!.size).toBeCloseTo(82 / 42, 12);

  const callAndAllIn = `kind: poker.table
seat A 100 AsKd
seat B 100
seat C 30
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:b60 C:i28" cards=2c7dJh`;
  const flopActions = replayedActions(callAndAllIn)!.filter((action) => action.street === 1);
  expect(flopActions).toHaveLength(2);
  expect(flopActions[0]).toMatchObject({ seat: "B", move: "b", raises: 0 });
  expect(flopActions[1]).toMatchObject({ seat: "C", move: "c", raises: 1 });
  expect(flopActions[1]!.size).toBeCloseTo(28 / 66, 12);
});

test("multiway analysis refuses unsupported games and streets, and never implies a GTO solution", async () => {
  const preflop = `kind: poker.table
seat A 200 AsKd
seat B 200
seat C 200
street pre "B:p1 C:p2 A:c B:c C:k"`;
  const pre = tool("decision", { block: preflop, step: -1 })!;
  expect(pre.multiway).toMatchObject({ supported: false });
  expect(pre.multiway.reason).toContain("flop, turn and river");
  expect(pre.multiway).not.toHaveProperty("estimatedEquity");

  const omaha = `kind: poker.table
game omaha
seat A 200 AsKsQdJd
seat B 200
seat C 200
street pre "B:p1 C:p2 A:c B:c C:k"
street flop "B:k" cards=2c7dJh`;
  const om = tool("decision", { block: omaha, step: -1 })!;
  expect(om.multiway).toMatchObject({ supported: false });
  expect(om.multiway.reason).toContain("Hold’em only");
  expect(om.multiway).not.toHaveProperty("estimatedEquity");

  // Solvers and implied GTO advice remain heads-up only.
  expect(await answer({ id: 1, method: "tool", name: "solve-spot", args: { block: threeVisible, step: -1 } })).toBeNull();
  const threeWayEquity = tool("equity", { game: "holdem", hands: "AsKd,QsQd,????", board: "2c7dJh", dead: "" }) as any;
  expect(threeWayEquity).not.toBeNull();
  expect(threeWayEquity.shares).toHaveLength(3);
  expect(threeWayEquity.shares.reduce((sum: number, share: number) => sum + share, 0)).toBeCloseTo(1, 9);
  expect(threeWayEquity).not.toHaveProperty("showdown");
});
