import { expect, test } from "vitest";
import { answer } from "./answer.ts";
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
  });
  const facts = view.multiway;
  expect(facts.estimatedEquity).toBeGreaterThan(0);
  expect(facts.estimatedEquity).toBeLessThan(1);
  expect(facts.uniformEquity).toBeGreaterThan(0);
  expect(facts.uniformEquity).toBeLessThan(1);
  expect(facts.estimatedCallEv).toBeCloseTo(facts.estimatedEquity * 14 - 4, 9);
  expect(facts.equityMethod).toContain("seeded estimate");
  expect(facts.assumptions).toMatch(/estimate|not a GTO solution/i);
  expect(facts.limitations).toContain("not a GTO solution");
  expect(facts.limitations).toContain("heads-up");
  // The tutor's facts for a multiway table carry the same public facts.
  expect(answer({ id: 1, method: "facts", subject: "poker", place: "lesson", text: threeVisible } as never)).toEqual(view);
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
  });
  expect(view.multiway.estimatedEquity).toBeGreaterThan(0);
  expect(view.multiway.estimatedEquity).toBeLessThan(1);
  expect(view.multiway.assumptions).toContain("1 visible, 1 hidden");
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
