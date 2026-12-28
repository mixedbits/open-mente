import { readFileSync } from "node:fs";
import { equity } from "./equity.ts";
import { expect, test } from "vitest";
import { answer, grade } from "./answer.ts";
import { BLOCK, draw, readTable, presentation } from "./table.ts";

test("the plugin manifest strings stay inside the host schema limits", () => {
  const raw = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")) as {
    manifest: {
      about?: string;
      guidance?: string;
      kinds?: { help: string; asking?: string; beside?: string }[];
      tools?: { description: string }[];
    };
  };
  const manifest = raw.manifest;
  expect(manifest.about?.length ?? 0).toBeLessThanOrEqual(240);
  expect(manifest.guidance?.length ?? 0).toBeLessThanOrEqual(1000);
  for (const kind of manifest.kinds ?? []) {
    expect(kind.help.length).toBeLessThanOrEqual(800);
    expect(kind.asking?.length ?? 0).toBeLessThanOrEqual(900);
    expect(kind.beside?.length ?? 0).toBeLessThanOrEqual(900);
  }
  for (const tool of manifest.tools ?? []) expect(tool.description.length).toBeLessThanOrEqual(400);
});
test("the still shows the learner's cards, pot and call only", () => {
  const result = answer({ id: 1, method: "still", kind: "table", description: { spot: "river-call-v1" } })! as {
    svg: string;
    words: string;
  };
  expect(result.svg).toContain("Pot 100");
  expect(result.svg).toContain("Kc Qc");
  expect(result.svg).toContain("?? ??");
  expect(result.svg).not.toMatch(/AsJs|AcJc|NashConv/);
  expect(result.words).toContain("costs 50 to call");
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(64 * 1024);
});
test.each(["call / 33.3", "fold / 33.333%", "CALL / 33.33"])("equivalent answers score full credit: %s", (given) => {
  expect(grade(given)?.score).toBe(1);
});
test("incorrect equity scores zero, unreadable responses are left ungraded", () => {
  expect(grade("call / 50")?.score).toBe(0);
  for (const given of ["", "constructor", "raise / 33.3", "fold / NaN", "fold / 101"]) expect(grade(given)).toBeNull();
});
test("only a completed practice response reveals the bounded strategy", () => {
  const ask = (given: string) => answer({ id: 1, method: "ask", kind: "table", data: { spot: "river-call-v1", given } });
  expect(ask("")).toBeNull();
  expect(ask("fold / 33.33")).toMatchObject({
    score: 1,
    strategy: { combos: expect.arrayContaining([expect.objectContaining({ heroShare: 1 })]) },
  });
});
test("a single exercise is supplied once and checked with the private key", () => {
  const req = {
    id: 1,
    method: "exercises" as const,
    kind: "table",
    task: "river-decision",
    count: 1,
    difficulty: 2,
    topics: ["poker pot odds"],
    avoid: [],
  };
  const question = (answer(req) as { block: string; key: string }[])[0]!;
  expect(question.block).toBe(BLOCK);
  expect(answer({ ...req, avoid: [BLOCK] })).toEqual([]);
  expect(
    answer({
      id: 1,
      method: "grade",
      kind: "table",
      task: "river-decision",
      description: "elsewhere",
      answer: "call / 33.3",
    }),
  ).toBeNull();
});
test.each(["\nspot: other", "\nconstructor: a", "\nfigure: <img>", "\nboard: " + "X".repeat(4000)])(
  "malformed block %# is rejected",
  (tail) => {
    expect(() => readTable(BLOCK + tail)).toThrow();
  },
);

const hand = 'kind: poker.table\nseat A 100 AsKd\nseat B 100\nstreet pre "A:p1 B:p2 A:c B:k"\nstreet flop B:b4 cards=2c7dJh';
function tool(name: string, args: Record<string, string | number>) {
  return answer({ id: 1, method: "tool", name, args });
}
test("tutor marks circle seats, cards and pot and are checked like the rest of a table", () => {
  const block = hand.replace("kind: poker.table", "kind: poker.table\nmark: A As Kd pot");
  const table = readTable(block);
  expect(table.drill).toBe(false);
  if (table.drill) return;
  expect(table.hand.mark).toEqual(["A", "As", "Kd", "pot"]);
  const last = table.hand.frames.length - 1;
  const still = presentation(table.hand, last).still;
  expect(still.svg).toContain("Marked: A As Kd pot");
  expect(still.svg.match(/stroke="#73e6ff"/g)?.length).toBeGreaterThanOrEqual(4);
  expect(still.words).toContain("Marked: A As Kd pot");
  const round = readTable(table.hand.block);
  expect(round.drill || round.hand.mark).toEqual(["A", "As", "Kd", "pot"]);
  const plain = readTable(hand);
  if (plain.drill) return;
  expect(presentation(plain.hand, last).still.svg).not.toContain("#73e6ff");
  expect(presentation(plain.hand, last, false, ["A", "As"]).still.svg).toContain("Marked: A As");
  for (const bad of ["mark: A A", "mark: Z", "mark: ??", "mark: 2h", "mark: A AsKd", "mark:", "mark: A\nmark: B"]) {
    expect(() => readTable(hand.replace("kind: poker.table", "kind: poker.table\n" + bad)), bad).toThrow();
  }
  expect(() => readTable(BLOCK + "\nmark: A")).toThrow();
});
test("public views stop at the requested action and the saved picture matches the opening step", () => {
  const later = hand + "\nstreet turn cards=Qs";
  const view = (block: string, step: number) => tool("inspect-table", { block, step });
  expect(view(hand, 2)).toEqual(view(later, 2));
  expect(view(hand, 2)).toMatchObject({ pot: 1, board: [] });
  expect(view(hand, -1)).toMatchObject({
    pot: 8,
    seats: [
      { stack: 98, toMatch: 4 },
      { stack: 94, toMatch: 0, cards: ["??", "??"] },
    ],
  });
  expect(view(hand, 100)).toBeNull();
  const description = answer({ id: 1, method: "read", kind: "table", text: hand });
  expect(description).toEqual({ block: hand });
  expect(answer({ id: 1, method: "still", kind: "table", description: { block: hand } })).toMatchObject({
    words: expect.not.stringContaining("Board"),
    svg: expect.stringContaining("Pot 0"),
  });
  const still = (block: string) => answer({ id: 1, method: "still", kind: "table", description: { block } });
  expect(still(hand)).toEqual(still(hand.replace("2c7dJh", "4s8cQh")));
  expect(answer({ id: 1, method: "facts", subject: "poker", place: "tutor", text: hand })).toEqual(view(hand, 0));
});
test("writer checks reject bad cards, inherited keys and invalid streets", () => {
  for (const block of [
    hand.replace("2c", "As"),
    hand.replace("flop", "turn"),
    hand + "\ngame constructor",
    hand + "\n__proto__: bad",
  ]) {
    expect(answer({ id: 1, method: "check", place: "lesson", text: "```interactive\n" + block + "\n```" })).toMatchObject({
      ok: false,
    });
  }
});
test.each([
  ["holdem", "pre"],
  ["omaha", "pre"],
  ["omaha8", "pre"],
  ["stud", "third"],
  ["stud8", "third"],
  ["27", "deal"],
])("replay %s", (game, street) => {
  const block = `kind: poker.table\ngame ${game}\nseat A 60\nseat B 60\nstreet ${street} "A:p1 B:p2"`;
  expect(tool("inspect-table", { block, step: -1 })).toMatchObject({ game, pot: 3 });
});
test.each([
  ["holdem", "2h3h,4c5c", "AsKsQsJsTs", [0.5, 0.5]],
  ["omaha", "AsKs7h6h,5c5dJcTd", "2s5s9hTcQs", [1, 0]],
  ["omaha8", "As2dQcJh,KhKs9d9h", "3c4sKd8cTd", [0.5, 0.5]],
  ["omaha8", "As2dQcJh,KhKs9d9h", "3c4sKdKcTd", [0, 1]],
  ["stud", "AsAc3h8s9dJc6s,KdKh5d2c3d4cQh", "", [1, 0]],
  ["stud", "AsAc3h8s9dJc,KdKh5d2c3d4c", "6s", [0, 1]],
  ["stud8", "As2c3h4s9dJc6s,KdKh5d2d3d4cKs", "", [0.5, 0.5]],
  ["27", "As2c3h4d5s,2h3d4s5h6d", "", [1, 0]],
] as const)("showdown %s %s", (game, hands, board, shares) => {
  expect(tool("equity", { game, hands, board, dead: "" })).toMatchObject({ method: "exact", rounds: 1, shares });
});
test("uniform equity includes dead cards, estimates are repeatable", () => {
  const run = (board: string) => tool("equity", { game: "holdem", hands: "AcAd,KcKd", board, dead: "2h" });
  expect(run("2s3h4d9d")).toMatchObject({ method: "exact", rounds: 43, shares: [41 / 43, 2 / 43] });
  expect(run("")).toMatchObject({
    method: "seeded estimate",
    rounds: 3000,
    shares: [0.8268333333333333, 0.17316666666666666],
  });
  expect(run("")).toEqual(run(""));
  expect(run("2h")).toBeNull();
  expect(run("AsKsQsJsTs9s")).toBeNull();
});
test("conditional range, blockers, weights and call arithmetic", () => {
  const run = (range: string) => tool("range-equity", { hero: "KcQc", board: "Ks9d7c4h2s", dead: "", range });
  expect(run("AsJs@1,AcAd@3")).toMatchObject({ heroShare: 0.25 });
  for (const range of ["AsJs@0", "AcAd@1,AdAc@1", "Ks8s@1", "AsJs@-1"]) expect(run(range)).toBeNull();
  expect(tool("call-ev", { pot: 100, cost: 50, equity: 0.25 })).toMatchObject({
    breakEven: 1 / 3,
    callEv: -12.5,
    foldEv: 0,
  });
  expect(tool("call-ev", { pot: 100, cost: 50, equity: 25 })).toBeNull();
});
test("a full Stud table stays inside the host's preview and reply budgets", () => {
  const seats = Array.from("ABCDEFGH", (id) => "seat " + id + " 99999").join("\n");
  const block = `kind: poker.table\ngame stud\n${seats}\nstreet third\nstreet fourth\nstreet fifth\nstreet sixth\nstreet seventh "A:b12345 B:c C:c D:c E:c F:c G:c H:c"`;
  const result = answer({ id: 1, method: "still", kind: "table", description: { block } }) as { svg: string };
  expect(result.svg.length).toBeLessThan(60000);
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(64000);
});

test("the shared sampler agrees with exact turn equity across all 91,080 deals", () => {
  const board = "2s3h4d9d",
    hero = "AcAd";
  const used = new Set((hero + board).match(/../g));
  const run = (river: string) => equity("holdem", hero + ",????", board + river, "")!;
  let won = 0,
    deals = 0;
  for (const rank of "23456789TJQKA")
    for (const suit of "cdhs") {
      const river = rank + suit;
      if (used.has(river)) continue;
      // Fixing the river leaves just the opponent's two ordered cards to enumerate.
      const result = run(river);
      expect(result.method).toBe("exact");
      won += result.shares[0]! * result.rounds;
      deals += result.rounds;
    }
  expect(deals).toBe(46 * 45 * 44);
  const estimate = run("");
  expect(estimate.method).toBe("seeded estimate");
  expect(Math.abs(estimate.shares[0]! - won / deals)).toBeLessThan(0.02);
});

test("legacy river answers retain their tolerance and grade returns only score and feedback", () => {
  for (const action of ["call", "fold"]) {
    for (const [percent, score] of [
      [33.23333333, 0],
      [33.23333334, 1],
      [33.43333333, 1],
      [33.43333334, 0],
    ]) {
      const result = answer({
        id: 1,
        method: "grade",
        kind: "table",
        task: "river-decision",
        description: "river-call-v1",
        answer: action + " / " + percent,
      });
      expect(result).toEqual({ score, feedback: expect.stringContaining("Calling costs") });
    }
  }
});

test("browser builds cannot import the SDK grading entry point", async () => {
  const { build } = await import("esbuild");
  const bundle = (platform: "node" | "browser") =>
    build({
      stdin: { contents: 'export { numeric } from "@openmente/simulation-sdk/grading";', resolveDir: import.meta.dirname },
      platform,
      bundle: true,
      write: false,
      logLevel: "silent",
    });
  await expect(bundle("node")).resolves.toBeDefined();
  await expect(bundle("browser")).rejects.toThrow(/Could not resolve.*simulation-sdk\/grading/);
});

test("each poker picture matches its description and visible facts through the flop", () => {
  const table = readTable(hand),
    other = readTable(hand.replace("2c7dJh", "4s8cQh"));
  if (table.drill || other.drill) throw Error("Expected a replay");
  for (const [step, frame] of table.hand.frames.entries()) {
    const { view, still } = presentation(table.hand, step);
    expect(view).toEqual(tool("inspect-table", { block: hand, step }));
    expect(still.words).toContain("Pot " + frame.pot);
    expect(still.svg).toContain("Pot " + frame.pot);
    if (!frame.board.length) {
      expect(presentation(other.hand, step).still).toEqual(still);
      expect(still.words).not.toContain("Jh");
    } else {
      expect(still.words).toContain("Board 2c 7d Jh");
      expect(still.svg).toContain("Jh");
    }
  }
});

test("folded cards and bets from the previous street disappear with the artwork", () => {
  const folded = readTable(hand.replace("B:b4", '"B:b4 A:f"'));
  const showdown = readTable(hand.replace("B:b4", '"B:b4 A:c"') + "\nstreet show A:w12");
  if (folded.drill || showdown.drill) throw Error("Expected a replay");
  const last = presentation(folded.hand, folded.hand.frames.length - 1);
  expect(last.view.seats[0]).toMatchObject({ cards: [], folded: true });
  expect(last.still.words).not.toContain("As Kd");
  expect(last.still.svg).not.toContain("As Kd");
  const revealed = presentation(showdown.hand, showdown.hand.frames.length - 1);
  expect(revealed.view.seats.map((s) => s.paidThisStreet)).toEqual([0, 0]);
});

test("game and seat rows after a street draw as they do before it", () => {
  const street = 'street pre "A:p1"';
  const words = (rows: string[]) => {
    const table = readTable(["kind: poker.table", ...rows].join("\n"));
    if (table.drill) throw Error("Expected a hand");
    const { svg, words } = presentation(table.hand, 1).still;
    expect(svg).toContain("<svg");
    return words;
  };
  const seats = ["seat A 60 AsKsQsJs", "seat B 60"];
  const inOrder = words(["game omaha", ...seats, street]);
  expect(words([...seats, street, "game omaha"])).toBe(inOrder);
  expect(words([seats[0]!, street, seats[1]!, "game omaha"])).toBe(inOrder);
});
test("every table shows its burned cards, face down and only in the picture, unless told not to", () => {
  const last = (text: string) => {
    const table = readTable(text);
    if (table.drill) throw Error("Expected a hand");
    return presentation(table.hand, table.hand.frames.length - 1);
  };
  const river = hand + "\nstreet turn cards=Qs\nstreet river cards=3d";
  const shown = last(river);
  const hidden = last(river.replace("seat A", "burn false\nseat A"));
  expect(last(river.replace("seat A", "Burn false\nseat A"))).toEqual(hidden);
  expect(shown.still.svg).toMatch(/aria-label="[^"]*3 burned/);
  expect(hidden.still.svg).not.toMatch(/burned|Burn/);
  // Not in what the tutor and the tools are told.
  expect(shown.view).toEqual(hidden.view);
  expect(shown.still.words).toBe(hidden.still.words);
  expect(shown.still.words).not.toMatch(/burn/i);
  expect(last("kind: poker.table\nhand: holdem;200;AsKd;-;/Yp1.Op2.Yc.Ok;QsJs3d").still.svg).toContain("1 burned");
  expect(last("kind: poker.table\npot 40\nseat A 100\nseat B 100\nstreet turn cards=2c7dJhQs").still.svg).toContain("2 burned");
  expect(draw()).toContain("3 burned");
});
test("the tables the guide and the tutor's help show can be drawn, and their facts told", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const blocks = [...read("../README.md").matchAll(/```interactive\n([\s\S]*?)```/g)].map(([, block]) => block!.trim());
  const { help } = JSON.parse(read("../plugin.json")).manifest.kinds[0];
  expect(help).toContain("pot 40, seats, then street turn cards=2c7dJhQs");
  blocks.push("kind: poker.table\npot 40\nburn true\nseat A 100 AsKd\nseat B 100\nstreet turn cards=2c7dJhQs");
  expect(blocks).toHaveLength(5);
  for (const block of blocks) expect(answer({ method: "check", text: "```interactive\n" + block + "\n```" } as never), block).toEqual({ ok: true });
  const coded = blocks.find((block) => block.includes("hand:"))!;
  expect(JSON.stringify(answer({ method: "facts", place: "lesson", text: "```interactive\n" + coded + "\n```" } as never))).toContain("Qs");
});

test("decisions use only the visible prefix, even when later cards change", () => {
  const at = (block: string, step: number) => tool("decision", { block, step });
  expect(at(hand, 2)).not.toHaveProperty("actions");
  expect(at(hand, 3)).toMatchObject({ actions: { actor: "A", call: 1, raiseTo: { min: 4, max: 100 } } });
  expect(at(hand, -1)).toMatchObject({ actions: { actor: "A", call: 4, breakEven: 1 / 3, raiseTo: { min: 8, max: 98 } } });
  const reveal = (cards: string) => hand + '\nstreet show A:w8 deal="B:' + cards + '"';
  for (const cards of ["AcAd", "3s4d"]) {
    const block = reveal(cards);
    expect(at(block, 7)).toEqual(at(hand, -1));
    expect(at(block, -1)).not.toBeNull();
    for (const method of ["still", "facts"]) {
      const get = (text: string) => answer({ id: 1, method, place: "tutor", kind: "table", text, description: { block: text } } as never);
      expect(get(block)).toEqual(get(hand));
    }
  }
});
test("check explicit claims against the preceding replay", () => {
  const check = (lines: string) => answer({ method: "check", text: "```interactive\n" + hand + "\n```\n" + lines } as never);
  expect(check("Pot: 8\nTo match A: 4\nHand A: High card")).toEqual({ ok: true });
  expect(check("Pot: 4\nTo match B: 4\nHand B: Flush")).toMatchObject({ ok: false, notes: [expect.any(String), expect.any(String), expect.any(String)] });
});
test("blinds alone suffice but illegal action order and raises do not", () => {
  const ask = (more: string) => tool("decision", { block: 'kind: poker.table\nseat A 100\nseat B 100\nstreet pre "A:p1 B:p2' + more + '"', step: -1 });
  expect(ask("")).toMatchObject({ actions: { actor: "A", call: 1 } });
  for (const move of [" B:r5", " A:r3"]) expect(ask(move)).not.toHaveProperty("actions");
});
