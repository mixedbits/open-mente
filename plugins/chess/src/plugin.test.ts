import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { manifestSchema } from "../../../packages/gateway/src/plugins/host.ts";
import type { Data } from "@openmente/plugin-sdk";
import { answer, still } from "./answer.ts";
import { check, written } from "./check.ts";
import { facts as factsUntil } from "./facts.ts";
import { bestLines, hasEngine, MOST_TIME } from "./engine.ts";
import { type Board, figures, readBoard } from "./figure.ts";
import { after, inCheck, legalMoves, play, readFen, START } from "figurefactory-chess/rules";
import { reply } from "./game.ts";
import { levelAt, lookFor } from "./levels.ts";
import { pick, type Seen, type Skill } from "./pick.ts";
import { type Ended, gameOf, LEAST, MOST, nextOwn, replay } from "./played.ts";
import { ratingsOf } from "./rating.ts";
import { linesIn, playLine, startPosition, writeFen } from "./lines.ts";
import { LINES } from "./openings.ts";
import { NOT_PINNED, pinsIn, reaching, seen } from "./sees.ts";

const facts = (text: string) => factsUntil(text, performance.now() + MOST_TIME);

const RUY = `kind: chess.board
title: The Ruy Lopez
moves "e4 e5 Nf3 Nc6"
step "The bishop attacks the knight" moves="Bb5" arrow="b5>c6 c6>e5"`;
const FORK = `kind: chess.board
title: A fork
position "r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1"
step "Check, and the rook" moves="Nc7+"`;
const fenced = (block: string) => `Look:\n\n\`\`\`interactive\n${block}\n\`\`\`\n`;
/** Right texts that an eager reading of their moves would call wrong. */
const RIGHT = [
  "After 1. e4 e5 2. Nf3, e5 is attacked.", "After 1. e4 e5 2. Nf3 e5 is attacked.", "1. e4 e5 2. Nf3 Nc6 3. Bc4, f7 is under fire.",
  "1. e4 e5 2. Nf3 Nc6 3. Bb5, Bc4 or d4 are the main moves.", "White opens 1. e4, d4 or c4.", "1. e4, d4, e5, d5: the centre squares.",
  "The Italian is 1. e4 e5 2. Nf3 Nc6 3. Bc4. The Najdorf runs 2. Nf3 d6 3. d4 cxd4 4. Nxd4.",
  fenced(RUY) + "Against the French, 3. Nc3 Bb4 4. e5 c5.", "1. e4 (1. d4 d5) e5 2. Nf3 Nc6 3. Bb5", "1. e4 {King's pawn} c5 2. Nf3 d6 3. d4 cxd4",
  "Pawn ending: 1. e4 Kf7 2. Ke2 Ke6", "Back rank: 1. h3 Rd1+ 2. Kh2", "Puzzle A: 1. Nf3+ Kh1 2. Qg2#", fenced(FORK) + "Another: 1. Nf6+ Kh8 2. Rg8#",
  "You cannot play 1. e4 e5 2. Ke3 because the king moves one square.", "1. e4 e5 2. O-O is not allowed: the bishop is in the way.", "Which is illegal? B) 1. e4 e5 2. Bxe5",
  "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Qe2 Nf6 5. Nf3-g5",
  "The four main replies:\n1. e4 e5 (Open Game)\n2. e4 c5 (Sicilian)\n3. e4 e6 (French)\n4. e4 c6 (Caro-Kann)", "1. e4 e5\n2. e4 c5\n3. d4 d5", "1. Nf3 Nf6\n2. Nc3 Nc6\n3. Nf3 Nc6",
  "Kings on e1 and e8, pawns on e2 and e7. The race: 1. e4 e5 2. Kf2 Kf7.", "Each side has a king and the a- and h-pawns, a pure race. After 1. a4 h5 2. a5 h4 3. a6 h3 4. a7 h2 5. a8=Q h1=Q",
  "Knight ending: 1. Nf3 d5 2. Ke2 d4 3. Kd3", "Puzzle: White to play. 1. Nf3 Nf6 2. Nxe5 regains the pawn.", "From a middlegame: 1. d4 e5 2. Nxe5 Nxe5 3. dxe5",
  "Exchange on d5: 1. c4 e6 2. cxd5 exd5 3. Nc3", "Minority attack from a Carlsbad structure: 1. b4 a6 2. a4 b5 3. axb5 cxb5", "Chess960: 1. e4 e5 2. O-O",
];
const board = (block: string): Board => {
  const read = readBoard(block);
  if (!("script" in read)) throw new Error(read.wrong.join(" "));
  return read;
};

describe("a board in a text", () => {
  it("is read, with the position at every step", () => {
    const { positions, sans, played, wrong } = board(RUY);
    expect(sans).toEqual(["e4", "e5", "Nf3", "Nc6", "Bb5"]);
    expect(played).toEqual([0, 1, 2, 3, 4, 5]);
    expect(writeFen(positions[5]!)).toBe("r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3");
    expect(wrong).toEqual([]);
  });

  it("agrees with the figure on how many moves each step plays, in a long game too", () => {
    const shuffle = Array.from({ length: 60 }, (_, k) => ["Nf3", "Nf6", "Ng1", "Ng8"][k % 4]).join(" ");
    const long = board(`kind: chess.board\nmoves "${shuffle}"\nstep "And then" moves="e4"`);
    const drawn = figures.renderFigure(long.script);
    if (!drawn.ok) throw new Error();
    expect(drawn.timeline!.steps).toHaveLength(long.positions.length - 1);
    expect(long.played.at(-1)).toBe(61);
    for (const step of [0, 3, long.positions.length - 1]) {
      const at = figures.renderFigure(long.script, { step });
      if (!at.ok) throw new Error();
      expect(at.svg).toContain(long.positions[step]!.turn === "w" ? "White to move" : "Black to move");
    }
  });

  it("is read as meant when it is written with colons, without quotes, or as a whole figure", () => {
    const { script } = board(RUY);
    expect(board(`Title: The Ruy Lopez\nkind: chess.board\nmoves: e4 e5 Nf3 Nc6\nstep: "The bishop attacks the knight" moves="Bb5" arrow="b5>c6 c6>e5"`).script).toBe(script);
    expect(board(`kind: chess.board\nchess "Mine"\nmoves "e4"`).script).toBe('chess "Mine"\nmoves "e4"');
    expect(board(`kind: chess.board\ntitle: He said "go"\nposition: r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1`).positions).toHaveLength(1);
    expect(board("kind: chess.board").positions).toHaveLength(1);
  });

  it("has a picture and words that stand alone, small enough to keep", () => {
    const kept = still(RUY)!;
    expect(kept.svg).toMatch(/^<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*<\/svg>\s*$/);
    expect(kept.svg).not.toContain("data-timeline");
    expect(kept.svg.length).toBeLessThan(60_000);
    expect(kept.words).toContain("The Ruy Lopez.");
    expect(kept.words).toContain("bishops c1 b5");
    expect(kept.words).toContain("Moves: 1. e4 e5 2. Nf3 Nc6 3. Bb5.");
    expect(still(`kind: chess.board\nposition "nonsense"`)).toBeNull();
    const all = still(`kind: chess.board\nmoves "${Array.from({ length: 200 }, (_, k) => ["Nf3", "Nf6", "Ng1", "Ng8"][k % 4]).join(" ")}"\n${Array.from({ length: 20 }, (_, k) => `step "${"long ".repeat(50)}${k}" arrow="a1>h8 a8>h1" mark="a1 b2 c3 d4"`).join("\n")}`)!;
    expect(all.svg.length).toBeLessThan(60_000);
  });
});

describe("the rules, checking a text", () => {
  it("find nothing wrong in one that is right", () => {
    for (const text of [
      "No chess here. In 1. e4 there is one move.",
      fenced(RUY) + "After **3. Bb5** a6 4. Ba4 Nf6 White castles: 5. O-O.",
      "The main line is 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6, or 3. Bc4 Bc5, the Italian; also 3...Nf6.",
      fenced(FORK) + "So 1. Nc7+ Kd7 2. Nxa8 wins the rook.",
      // A list of first moves is no game.
      "Good first moves:\n1. e4\n2. d4\n3. c4\n4. Nf3",
      // About a board that isn't in the text: nothing can be said.
      "In that position 1. Rd8+ Rxd8 2. Rxd8# is mate, and 17. Qxh7+ Kf8 too.",
      "1. e4! e5?! 2. Nf3 1-0",
      "From r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1 White plays 1. Nc7+ and takes the rook.",
      ...RIGHT,
      "It scored 3.5 points, see figure 2. b) and 4. a6.",
    ]) expect(check(text), text).toEqual({ ok: true });
  });

  it("name a move that can't be played, and what could be", () => {
    const bad = check(fenced(RUY.replace("Nc6", "Nc5")));
    expect(bad).toMatchObject({ ok: false });
    expect(JSON.stringify(bad)).toContain("The Ruy Lopez");
    expect(JSON.stringify(bad)).toMatch(/Nc5.*Nc6/);
    const line = check("Play 1. e4 e5 2. Nf3 Nc6 3. Bb6 now.");
    expect(line).toMatchObject({ ok: false });
    expect(JSON.stringify(line)).toMatch(/Bb6.*Bb5/);
    // From the board in the text, not only from the start of a game.
    expect(check(fenced(FORK) + "Then 1. Nc7+ Kd7 2. Nxb8 wins.")).toMatchObject({ ok: false });
    expect(check(fenced(`kind: chess.board\nposition "8/8/8 w"`))).toMatchObject({ ok: false });
  });

  it("find a wrong line past brackets, comments and commas, and a wrong board in a list", () => {
    for (const text of ["1. e4 (1. d4 d5) e5 2. Nf3 {normal} Nc6 3. Bb6", "1. e4 e5, 2. Nf3 Nc6, 3. Bb6", `- See:\n  ${fenced(RUY.replace("Nc6", "Nc5")).replaceAll("\n", "\n  ")}`]) expect(check(text), text).toMatchObject({ ok: false });
  });

  it("take any text, quickly", async () => {
    const knights = (count: number) => Array.from({ length: count }, (_, k) => `${k % 2 ? "" : `${k / 2 + 1}. `}${["Nf3", "Nf6", "Ng1", "Ng8"][k % 4]}`).join(" ");
    const manyGames = `${Array.from({ length: 24 }, (_, k) => `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - ${k} 1`).join("\n")}\n\n${`${knights(200)} Qh8\n\n`.repeat(25)}`;
    const started = performance.now();
    for (const text of ["1. ".repeat(13_000), "1. e4 ".repeat(6000), "```interactive\n".repeat(2500), "1/".repeat(20_000), `1. ${"a4 ".repeat(13_000)}`, "((((1. e4 {", "rnbqkbnr/".repeat(4000), "(".repeat(40_000), "1. " + " ,".repeat(20_000), "1. e4" + " ".repeat(39_000), fenced(`kind: chess.board\ntitle: a${" ".repeat(39_000)}b`), manyGames]) {
      expect(() => check(text)).not.toThrow();
      
    }
    expect(performance.now() - started).toBeLessThan(3000);
    // With the engine too.
    for (const text of [manyGames, "1. e4 e5 2. Nf3 Nc6 3. Nxe5 wins a pawn.\n\n".repeat(900)]) {
      const at = performance.now();
      await answer({ method: "check", text });
      expect(performance.now() - at).toBeLessThan(1950);
    }
  }, 20_000);

  it("read lines only as far as their numbers follow", () => {
    const linesOf = (text: string) => linesIn(text).map(({ is: { number, turn, moves } }) => ({ number, turn, moves }));
    expect(linesOf("1. e4 e5 2. Nf3 3. Bb5")).toEqual([{ number: 1, turn: "w", moves: ["e4", "e5", "Nf3"] }, { number: 3, turn: "w", moves: ["Bb5"] }]);
    expect(linesOf("12...Qxf7+ 13.Kxf7")).toEqual([{ number: 12, turn: "b", moves: ["Qxf7+", "Kxf7"] }]);
    expect(written(12, "b", ["Qxf7+", "Kxf7", "Kd8"])).toBe("12… Qxf7+ 13. Kxf7 Kd8");
  });
});

describe("what stands how on a board", () => {
  const at = (fen: string) => {
    const read = readFen(fen);
    if (!read.ok) throw new Error(read.error);
    return read.position;
  };
  const RUY_FEN = "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3";

  it("is counted right: attackers, defenders and pins", () => {
    expect(seen(at(RUY_FEN))).toEqual({ attacked: ["Black pawn e5: by knight f3; defended by knight c6", "Black knight c6: by bishop b5; defended by pawn b7 and pawn d7"], pinned: NOT_PINNED });
    // With the d-pawn gone from d7 the knight is pinned.
    expect(seen(at(RUY_FEN.replace("pppp1ppp/2n5", "ppp2ppp/2np4"))).pinned).toBe("knight c6 to king e8 by bishop b5");
    expect(seen(at("4k3/4r3/8/8/8/4Q3/8/4RK2 b - - 0 1")).pinned).toBe("rook e7 to king e8 by queen e3");
    // Behind it is a piece worth less than the attacker, or its own side attacks: no pin.
    expect(seen(at("4k3/8/8/3r4/3n4/8/3Q4/4K3 b - - 0 1")).pinned).toBe(NOT_PINNED);
    expect(seen(at("3qk3/8/5n2/6B1/8/8/8/4K3 b - - 0 1")).pinned).toBe("knight f6 to queen d8 by bishop g5");
  });

  it("agrees with the rules, in games played at random", () => {
    let seed = 11;
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let game = 0; game < 25; game++) {
      let position = at(START);
      for (let ply = 0; ply < 80; ply++) {
        const legal = legalMoves(position);
        if (legal.length === 0) break;
        const mover = position.turn === "w";
        for (const { from, to, captured, capturedAt } of legal) if (captured !== undefined && capturedAt === undefined) expect(reaching(position.board, to, mover)).toContain(from);
        const king = position.board.indexOf(mover ? "K" : "k");
        expect(reaching(position.board, king, !mover).length > 0).toBe(inCheck(position));
        // A pinned piece never leaves its line.
        for (const { square, by, to } of pinsIn(position.board)) {
          if (to !== king) continue;
          for (const move of legal.filter(({ from }) => from === square)) expect(Math.abs(((move.to & 7) - (king & 7)) * ((by >> 3) - (king >> 3)) - ((move.to >> 3) - (king >> 3)) * ((by & 7) - (king & 7)))).toBe(0);
        }
        position = after(position, legal[Math.floor(next() * legal.length)]!);
      }
    }
  });

  it("answers what a board's own captions say is pinned, and only when it is said outright", () => {
    const says = (caption: string, moves = "e4 e5 Nf3 Nc6 Bb5") => check(fenced(`kind: chess.board\ntitle: A board\nmoves "${moves}"\nstep "${caption}" mark="e4"`));
    for (const wrong of ["The bishop pins the knight on c6 to the king", "The bishop pins Nc6 to the king on e8. White now threatens Nxe5.", "The knight on c6 is pinned", "Look at the pinned c6 knight"]) expect(says(wrong), wrong).toMatchObject({ ok: false, notes: [expect.stringContaining("the knight on c6 isn't pinned on this board")] });
    expect(check(fenced(RUY.replace("The Ruy Lopez", "The pinned knight on c6")))).toMatchObject({ ok: false });
    for (const right of [
      "The knight on c6 is not pinned: the d7 pawn is in the way", "If the d-pawn moves, the knight on c6 is pinned", "After d6 the knight on c6 is pinned", "Is the knight on c6 pinned?", "True or false: the knight on c6 is pinned",
      "d6 leaves the knight on c6 pinned", "The pawn that defends the knight on c6 is pinned", "The pressure pins down the knight on c6", "Many think the knight on c6 is pinned", "In the Steinitz Defence the knight on c6 is pinned", "The knight on f6 is pinned",
    ]) expect(says(right), right).toEqual({ ok: true });
    // On the way through a step, not only where it ends.
    expect(check(fenced(`kind: chess.board\nmoves "e4 e5 Nf3 d6 d4"\nstep "The bishop pins the knight on f3" moves="Bg4 dxe5 Bxf3 Qxf3"`))).toEqual({ ok: true });
    expect(says("Bg5 pins the knight on f6", "e4 e6 d4 d5 Nc3 Nf6")).toEqual({ ok: true });
    // A loose piece behind it is a pin to some.
    expect(check(fenced(`kind: chess.board\nposition "r5k1/8/2n5/8/4Q3/8/8/6K1 b - - 0 1"\nstep "The queen pins the knight on c6 to the rook" mark="a8"`))).toEqual({ ok: true });
    // In running text nothing is said of it.
    expect(check("1. e4 e5 2. Nf3 Nc6 3. Bb5\n\nThe knight on c6 is pinned.")).toEqual({ ok: true });
  });

  it("says when a list is cut short", () => {
    const { attacked } = seen(at("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1"));
    expect(attacked.length).toBe(12);
    expect(seen(at("qqqqkqqq/8/8/8/8/8/8/QQQQKQQQ w - - 0 1")).attacked.at(-1)).not.toMatch(/undefined/);
  });

  it("knows the openings people name", async () => {
    for (const { name, moves } of LINES) expect(playLine(startPosition(), moves).error, name).toBeUndefined();
    expect(await facts("Concept: The Ruy Lopez: ideas behind 3. Bb5")).toMatchObject({ of: "the Ruy Lopez, after 1. e4 e5 2. Nf3 Nc6 3. Bb5", pinned: NOT_PINNED });
    expect(await facts("Concept: The Najdorf Sicilian")).toMatchObject({ of: expect.stringContaining("Najdorf Sicilian, after 1. e4 c5") });
    // Two that part ways, or a line of its own: not guessed at.
    expect(await facts("Concept: The Ruy Lopez and the Italian Game")).toBeNull();
    expect(await facts("Concept: Ruy Lopez: 3... Nd4 4. Nxd4 exd4")).toBeNull();
    // In passing, or another opening whose name holds this one's.
    for (const other of ["Lessons already written: The Ruy Lopez, Pins.\nConcept: The Lucena position", "Concept: The Semi-Slav Defence", "Concept: The Accelerated Dragon variation", "Concept: Philidor's Defence in rook endings", "Concept: Not the Sicilian: 1. d4"]) expect(await facts(other), other).toBeNull();
  });
});

describe("the facts", () => {
  it("are of the last board, position or game asked about", async () => {
    expect(await facts(fenced(RUY))).toMatchObject({ toMove: "Black", position: expect.stringContaining("1B2p3") });
    expect(await facts(fenced(FORK))).toMatchObject({ state: "check", legalMoves: expect.stringContaining("Kd7") });
    // What is written after a board is what is asked about, when it can be followed; and which it is, is said.
    expect(await facts(`${fenced(RUY)}Now what about r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1?`)).toMatchObject({ of: "the position given", position: expect.stringContaining("3N4") });
    expect(await facts(`${fenced(RUY)}In my game I played 1. d4 d5 2. c4 e6 3. Nc3.`)).toMatchObject({ of: "the text, after 1. d4 d5 2. c4 e6 3. Nc3", toMove: "Black" });
    expect(await facts(`${fenced(RUY)}I play 3... a6 4. Ba4 Nf6 now.`)).toMatchObject({ toMove: "White", position: expect.stringContaining("B3P3") });
    expect(await facts(`${fenced(RUY)}Is 3... a6 good?`)).toMatchObject({ of: 'the board "The Ruy Lopez", after its last move' });
    expect(await facts("From r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1 I went 1. Nc7+ Kd7")).toMatchObject({ toMove: "White", position: expect.stringContaining("2Nk4") });
    expect(await facts("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 (4. Ba4 is usual) dxc6 5. O-O. What now?")).toMatchObject({ toMove: "Black", position: expect.stringContaining("RNBQ1RK1") });
    expect(await facts(`${fenced(RUY)}Against the French, 3. Nc3 Bb4 4. e5 c5?`)).toBeNull();
    expect(await facts("I played 1. f3 e5 2. g4 Qh4#")).toMatchObject({ state: "checkmate" });
    expect(await facts("What does 1. e4 do?")).toBeNull();
    expect(await facts("How does a knight move?")).toBeNull();
    // Fits what the app gives a plugin's facts, in the position with the most moves there can be.
    expect(JSON.stringify(await facts("R6R/3Q4/1Q4Q1/4Q3/2Q4Q/Q4Q2/pp1Q4/kBNN1KB1 w - - 0 1")).length).toBeLessThan(2000);
  });
});

describe.runIf(hasEngine())("the engine", () => {
  const RUY_LINE = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6";
  const wins = (text: string) => answer({ method: "check", text: `${RUY_LINE} is the main line.\n\n${text}` });

  it("sees a pawn taken back, and tells it to who writes that it is won", async () => {
    for (const wrong of [
      "The threat is 4. Bxc6 dxc6 5. Nxe5, and White has won a pawn.", "4. Bxc6 dxc6 5. Nxe5 wins a pawn, but gives up the bishop.", "Then 4. Bxc6 dxc6 **5. Nxe5**. White has won the e5 pawn.",
      "White plays 4. Bxc6 dxc6 (or bxc6), giving up the bishop, and then 5. Nxe5 wins a pawn.", "After 4. Bxc6 dxc6 5. Nxe5 the pawn is won.",
    ]) expect(await wins(wrong), wrong).toMatchObject({ ok: false, notes: [expect.stringMatching(/After (?:4\. Bxc6 dxc6 )?5\. Nxe5 the engine plays 5… Qd4 6\. Nf3 Qxe4\+.*takes back what was won/)] });
    for (const right of [
      "After 4. Bxc6 dxc6 5. Nxe5 Qd4 Black wins the pawn back.", "4. Bxc6 dxc6 5. Nxe5 doesn't win a pawn: 5... Qd4 is a fork.", "4. Bxc6 dxc6 5. Nxe5 wins a pawn only for a moment: ...Qd4 follows.",
      "White can win a pawn in many ways.", "Try 4. Nxe5. Black plays 4... Nxe5, and White has lost a knight for a pawn.", "4. Bxc6 dxc6 doubles the pawns.", "In another game 14. Nxe5 won a pawn.",
      "After 4. Bxc6 dxc6 5. Nxe5, is the pawn won?", "4. Bxc6 is the Exchange Variation. White hopes to win the pawn ending later.",
    ]) expect(await wins(right), right).toEqual({ ok: true });
    const said = (text: string) => answer({ method: "check", text });
    for (const right of [
      "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 looks as if it wins a pawn, but White simply recaptures.", "1. e4 e5 2. Nf3 Nc6 3. d4 exd4: does it win a pawn? No, the knight takes on d4.", "1. e4 e5 2. Nf3 Nc6 3. d4 exd4. White gets the pawn next move; nobody has won material.",
      "1. d4 d5 2. c4 dxc4. Black takes the pawn, and White gains space with e4.", "1. e4 c5 2. Nf3 d6 3. d4 cxd4, Black gains a central pawn majority.", "1. e4 e5 2. Nf3 Nf6 3. Nxe5. Each side wins a pawn in the Petrov.",
      "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5. Now Black wins a piece with the queen's fork on g5.", "1. e4 e5 2. Qh5 Ke7 3. Qxe5# wins a pawn, and the game.",
      // The second line goes on from the first, and that fits two positions shown.
      "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 is one line, 1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 another.\n\n4. Bxc6 dxc6, and then 5. Nxe5 wins a pawn.",
      // Which of the two is meant can't be told by code.
      "First 4k3/8/3p4/4n3/8/8/8/4R1K1 w - - 0 1. Second 4k3/8/8/4n3/8/8/8/4R1K1 w - - 0 1. In the second, 1. Rxe5+ wins a knight.",
    ]) expect(await said(right), right).toEqual({ ok: true });
    expect(await said("After 1. e4 e5 2. Nf3 d6 3. Nxe5 White wins a pawn.")).toMatchObject({ ok: false });
  }, 30_000);

  it("tells what is best, and what is threatened, in moves and not in numbers", async () => {
    const ruy = (await facts(`${RUY_LINE.replace(" a6", "")}.`))!;
    expect(ruy.threat).toMatch(/^White to move here would play 4\. .*, which /);
    expect(ruy.engine).toMatch(/^at a short look, about level\. Best: 3… \S+ /);
    expect(ruy.threat).toContain("wins no material");
    // A piece left to be taken is a threat; one taken on the way to being lost again isn't said to be won.
    expect((await facts("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. a3 Nf6"))!.engine).toMatch(/Best: 5\. /);
    expect((await facts("1. e4 d5 2. Nf3 Nc6 3. h3 h6"))!).toMatchObject({ engine: expect.stringContaining("exd5") });
    expect((await facts("1. f3 e5 2. g4 is a blunder"))!).toMatchObject({ engine: expect.stringMatching(/^Black mates in 1\. Best: 2… Qh4#/) });
    // A pawn about to queen is a threat, though nothing is taken on the way.
    for (const fen of ["8/P6k/8/8/8/8/7K/8 b - - 0 1", "8/P7/8/8/8/6k1/8/K7 b - - 0 1", "r3k2r/1pp2p1p/8/pP6/P7/3K1Q2/1q2PPPP/RN3BNR b kq - 3 19"]) expect((await facts(`Position: ${fen}`))!.threat ?? "", fen).not.toContain("no material");
    expect(await facts("Position: 7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toMatchObject({ state: "stalemate" });
    expect(await facts("Position: 7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).not.toHaveProperty("threat");
    // Over, or with a king in check: no best move, and no threat.
    expect(await facts("1. f3 e5 2. g4 Qh4#")).not.toHaveProperty("engine");
    expect(await facts(fenced(FORK))).not.toHaveProperty("threat");
  });

  it("gives nothing rather than keep anyone waiting", async () => {
    expect(await bestLines([startPosition()], 1)).toEqual([undefined]);
    expect(await bestLines([], 1000)).toEqual([]);
  });
});

describe("which move a player makes", () => {
  const seen: Seen = new Map([
    // Near at hand the pawn is there to be had; further on it costs a rook.
    [1, [{ move: "a1a7", score: 400 }, { move: "e1e2", score: 0 }, { move: "e1d1", score: -100 }]],
    [6, [{ move: "e1e2", score: 0 }, { move: "e1d1", score: -50 }, { move: "a1a7", score: -2000 }]],
  ]);
  const legal = ["a1a7", "e1e2", "e1d1", "a1a2"];
  const clear: Skill = { sight: 1, haze: 0, missed: 0, most: 99_999, careless: 0 };
  const often = (skill: Skill, count = 400): Record<string, number> => {
    const made: Record<string, number> = {};
    for (let k = 0; k < count; k++) {
      const move = pick(seen, legal, skill);
      made[move] = (made[move] ?? 0) + 1;
    }
    return made;
  };

  it("is the best they see, as far as they look", () => {
    expect(often(clear)).toEqual({ a1a7: 400 });
    expect(often({ ...clear, sight: 12 })).toEqual({ e1e2: 400 });
  });

  it("gives away no more than they would, also where they don't see it", () => {
    expect(often({ ...clear, most: 500 })).toEqual({ e1e2: 400 });
    const hazy = often({ ...clear, haze: 5000, most: 500 });
    expect(hazy["a1a7"]).toBeUndefined();
    // One the engine doesn't list costs more than those it does, and nobody knows how much.
    expect(hazy["a1a2"]).toBeUndefined();
    expect(hazy["e1d1"]).toBeGreaterThan(100);
    expect(often({ ...clear, haze: 5000 })["a1a2"]).toBeGreaterThan(20);
  });

  it("is any there is when nothing is seen, and always a legal one", () => {
    expect(legal).toContain(pick(new Map(), legal, clear));
    expect(pick(seen, legal, { ...clear, careless: 1 }, () => 0.999)).toBe("a1a2");
    for (const chance of [0, 0.5, 0.999999]) expect(legal).toContain(pick(seen, legal, { ...clear, haze: 100, missed: 1 }, () => chance));
  });
});

describe("a board that asks, and one that points", () => {
  const castling = `kind: chess.board\ntitle: Which way?\nposition "1r4k1/8/b7/8/8/8/8/R3K2R w KQ - 0 1"`;

  it("knows every right move and what to say, and shows none of it", () => {
    const asked = board(`${castling}\nanswer "0-0-0"\nright "Only b1 is attacked."\nwrong: Look at the a6 bishop.`);
    expect(asked.question).toEqual({ answers: ["O-O-O"], right: "Only b1 is attacked.", wrong: "Look at the a6 bishop." });
    expect(asked.wrong).toEqual([]);
    expect(JSON.stringify([asked.script, still(`${castling}\nanswer "O-O-O"\nright "Only b1 is attacked."`)])).not.toMatch(/O-O-O|attacked/);
    expect(board(`${castling}\nanswer "Kd2, 1. Kf2 or Kd1"`).question!.answers).toEqual(["Kd2", "Kf2", "Kd1"]);
    for (const row of ['answer "O-O-O" "Kd2"', 'answer:"O-O-O Kd2"', 'answer = "O-O-O, Kd2"', "Answer: O-O-O Kd2"]) expect(board(`${castling}\n${row}`).question?.answers, row).toEqual(["O-O-O", "Kd2"]);
    // At the end of its moves.
    expect(board(`kind: chess.board\nmoves "f3 e5 g4"\nanswer "Qh4#"`).question!.answers).toEqual(["Qh4#"]);
    expect(board(castling).question).toBeUndefined();
  });

  it("sends an answer that can't be played back to its writer, and asks nothing then", () => {
    const wrong = `${castling}\nanswer "O-O"`;
    expect(board(wrong).question).toBeUndefined();
    expect(check(fenced(wrong))).toMatchObject({ ok: false, notes: [expect.stringContaining("its answer can't be played")] });
    expect(check(fenced(`${castling}\nanswer "O-O-O"`))).toEqual({ ok: true });
  });

  it("says what each step points at", () => {
    const { points } = board(`kind: chess.board\nstep "Out" moves="Nf3" arrow="f3>e5"\nstep "Mind this" mark="e4 d4" color=red`);
    expect(points.map(({ arrows, marks }) => [arrows.map(({ from, to }) => [from, to]), marks.map(({ square, hue }) => [square, hue])])).toEqual([[[[21, 36]], []], [[], [[28, "rose"], [27, "rose"]]]]);
  });
});

describe("a still picture of several steps", () => {
  it("shows the last with its words, and tells of all", () => {
    const kept = still(`kind: chess.board\ntitle: Reading hxg5\nposition "4k3/8/7p/6p1/7P/5N2/8/4K3 w - - 0 1"\nstep "The pawn takes" arrow="h4>g5"\nstep "Nxg5 would be the knight" arrow="f3>g5"`)!;
    expect(kept.svg).toContain("Nxg5 would be the knight");
    expect(kept.words).toContain("Its steps: The pawn takes Nxg5 would be the knight");
  });
});

it("writes a whole game down when asked, and says when it leaves some out", () => {
  const moves = Array.from({ length: 40 }, (_, k) => ["Nf3", "Nf6", "Ng1", "Ng8"][k % 4]!);
  expect(written(1, "w", moves, Infinity)).toContain("20. Ng1 Ng8");
  expect(written(1, "w", moves)).toMatch(/8\. Ng1 Ng8 …$/);
});

describe("the learner's rating", () => {
  const FOOL = ["f2f3", "e7e5", "g2g4", "d8h4"];
  const SCHOLAR = ["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7"];
  const game = (won: boolean, more: Partial<Ended> = {}): Ended => ({ start: START, moves: won ? SCHOLAR : FOOL, side: "w", elo: 1100, help: { asked: [], back: 0 }, ...more });
  const many = (count: number, each: (k: number) => Ended) => ratingsOf(Array.from({ length: count }, (_, k) => each(k)));

  it("goes to where half the games are won, and gets surer", () => {
    const { helped, alone } = many(30, (k) => game(k % 2 === 0));
    expect(Math.abs(helped.rating - 1100)).toBeLessThan(40);
    expect(alone).toEqual(helped);
    expect(helped.give).toBeLessThan(ratingsOf([game(true)]).helped.give);
    expect(helped.games).toBe(30);
    expect(ratingsOf([])).toMatchObject({ helped: { games: 0 }, alone: { games: 0 } });
  });

  it("is lower on their own the more help they had, and the same with help", () => {
    const [none, some, more, back] = [{ asked: [], back: 0 }, { asked: [0], back: 0 }, { asked: [0, 2], back: 0 }, { asked: [0], back: 1 }].map((help) => many(20, (k) => game(k % 2 === 0, k % 2 === 0 ? { help } : {})));
    expect(new Set([none, some, more, back].map((each) => each!.helped.rating)).size).toBe(1);
    expect(none!.alone.rating).toBeGreaterThan(some!.alone.rating);
    expect(some!.alone.rating).toBeGreaterThan(more!.alone.rating);
    expect(back!.alone.rating).toBe(more!.alone.rating);
    // Two questions about one move are help with one move.
    expect(many(1, () => game(true, { help: { asked: [2, 2], back: 0 } })).alone.rating).toBe(many(1, () => game(true, { help: { asked: [2], back: 0 } })).alone.rating);
  });

  it("is never higher on their own than with help, whatever came before", () => {
    let seed = 7;
    const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 300; k++) {
      const history = Array.from({ length: 1 + Math.floor(8 * chance()) }, () => {
        const each = game(chance() < 0.5, { elo: 600 + Math.floor(1000 * chance()), help: { asked: Array.from({ length: Math.floor(3 * chance()) }, (_, at) => at), back: 0 } });
        if (chance() < 0.3) delete each.help;
        return each;
      });
      const { helped, alone } = ratingsOf(history);
      if (alone.games) expect(alone.rating).toBeLessThanOrEqual(helped.rating);
    }
    expect(["w", "b"].map((side) => [0, 1, 2, 3].map((count) => nextOwn(START, Array(count).fill("x"), side as "w" | "b")))).toEqual([[0, 1, 1, 2], [0, 0, 1, 1]]);
  });

  it("goes by finished games from the usual start, given up ones among them, and by none gone on with", () => {
    const { help: _help, ...before } = game(true);
    expect(ratingsOf([before])).toMatchObject({ helped: { games: 1 }, alone: { games: 0 } });
    for (const not of [game(true, { fork: true }), game(true, { moves: ["e2e4", "e7e5"] }), game(true, { start: "7k/8/6K1/8/8/8/8/R7 w - - 0 1", moves: ["a1a8"] }), game(true, { moves: ["e2e5"] })]) expect(ratingsOf([not]).helped.games).toBe(0);
    const resigned = game(true, { moves: ["e2e4", "e7e5"], resigned: true });
    expect(ratingsOf([resigned]).helped.rating).toBeLessThan(800);
    expect(gameOf(resigned)!.end).toEqual({ won: "b", how: "resignation" });
    // Over on the board, it can't be given up.
    expect(gameOf(game(true, { resigned: true }))!.end!.how).toBe("checkmate");
  });
});

describe("a game against the engine", () => {
  const until = () => performance.now() + MOST_TIME;

  it("is played again from its moves, and none that can't be played", () => {
    expect(replay(START, ["e2e4", "e7e5"])).toMatchObject({ sans: ["e4", "e5"], moves: ["e2e4", "e7e5"], end: undefined });
    for (const [start, moves] of [[START, ["e2e5"]], [START, [7]], ["x", []], ["8/8/8/8/8/8/8/8 w - - 0 1", []], [START, Array(900).fill("e2e4")]] as const) expect(replay(start, moves)).toBeUndefined();
  });

  it("is over by the rules", () => {
    expect(replay(START, ["f3", "e5", "g4", "Qh4"])!.end).toEqual({ won: "b", how: "checkmate" });
    const end = (fen: string, moves: string[] = []) => replay(fen, moves)!.end;
    expect(end("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toEqual({ won: undefined, how: "stalemate" });
    expect(end("8/8/4k3/8/8/4KN2/8/8 w - - 0 1")?.how).toContain("too few");
    for (const goesOn of ["8/8/4k3/8/8/4KP2/8/8 w - - 0 1", "8/8/4k3/4n3/8/4KN2/8/8 w - - 0 1", "8/8/4k3/8/8/4KR2/8/8 w - - 99 90"]) expect(end(goesOn), goesOn).toBeUndefined();
    expect(end("8/8/4k3/8/8/4KR2/8/8 w - - 99 90", ["f3f4"])?.how).toContain("50 moves");
    const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    expect(replay(START, [...shuffle, ...shuffle.slice(0, 3)])!.end).toBeUndefined();
    expect(replay(START, [...shuffle, ...shuffle])!.end?.how).toContain("three times");
  });

  it("is played at the rating asked for: by chance alone at the least, and better at every step from there", async () => {
    const levels = Array.from({ length: (MOST - LEAST) / 50 + 1 }, (_, k) => levelAt(LEAST + 50 * k));
    expect(levels[0]!.careless).toBe(1);
    expect(levels.at(-1)).toMatchObject({ haze: 0, missed: 0, most: 0, careless: 0 });
    for (const name of ["missed", "careless", "most"] as const) levels.slice(3).forEach((level, k) => k && expect(level[name], name).toBeLessThanOrEqual(levels[k + 2]![name]));
    levels.forEach((level, k) => k && expect(level.sight).toBeGreaterThanOrEqual(levels[k - 1]!.sight));
    for (const level of levels) expect(lookFor(level).depth).toBeGreaterThanOrEqual(1);
    // By chance: any legal move, with no engine asked.
    expect(await reply({ start: START, moves: ["e2e4"], elo: LEAST }, 0, () => 0)).toEqual(hasEngine() ? { move: expect.stringMatching(/^[a-h][1-8][a-h][1-8]$/) } : { move: null, why: expect.any(String) });
    for (const wrong of [null, {}, { start: START, moves: [], elo: 0 }, { start: START, moves: [], elo: 9000 }, { start: START, moves: [], elo: "1200" }, { start: START, moves: ["a1a8"], elo: 1200 }, { start: "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", moves: [], elo: 1200 }]) await expect(reply(wrong, until()), JSON.stringify(wrong)).rejects.toThrow();
  });

  it.runIf(hasEngine())("is played well by a strong engine, in time, from any position and through the plugin's own door", async () => {
    const started = performance.now();
    // Mate in one, at the end of the moves before it.
    expect(await answer({ method: "ask", data: { start: START, moves: ["f2f3", "e7e5", "g2g4"], elo: MOST } }, until())).toEqual({ move: "d8h4" });
    expect(performance.now() - started).toBeLessThan(MOST_TIME);
    const { move } = (await reply({ start: "4k3/P7/4K3/8/8/8/8/8 w - - 0 1", moves: [], elo: 2000 }, until())) as { move: string };
    expect(play("4k3/P7/4K3/8/8/8/8/8 w - - 0 1", move).ok).toBe(true);
  });
});

describe("the plugin", () => {
  it("is described as the app reads it", () => {
    const { manifest } = JSON.parse(readFileSync("plugin.json", "utf8")) as { manifest: unknown };
    expect(manifestSchema.parse(manifest).id).toBe("chess");
  });

  it("answers each thing it is asked", async () => {
    const read = await answer({ method: "read", text: RUY });
    expect(await answer({ method: "still", description: read as Data })).toMatchObject({ words: expect.stringContaining("Ruy") });
    expect(await answer({ method: "read", text: `kind: chess.board\nposition "x"` })).toBeNull();
  });

  it.runIf(existsSync("dist/worker.mjs"))("runs as built, on a line in and a line out", () => {
    const run = spawnSync(process.execPath, ["dist/worker.mjs"], { input: `${JSON.stringify({ id: 7, method: "check", place: "lesson", text: "1. e4 e5 2. Nf3 Nc6 3. Bb6" })}\n`, env: {}, encoding: "utf8" });
    expect(JSON.parse(run.stdout)).toMatchObject({ id: 7, result: { ok: false } });
  });
});
