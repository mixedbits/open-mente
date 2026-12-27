import { prepared } from "./prepared.ts";
import { type ChildProcessByStdio, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

/** The solver: a program of its own (`engine/README.md`), asked for good play in a Hold’em hand between two players. */

/** Beside this program as built, or in the plugin's folder when it is run from its source. */
const PLACES = [join(import.meta.dirname, "engine"), join(import.meta.dirname, "..", "engine")];

function files(): { folder: string; program: string } | undefined {
  for (const folder of PLACES) {
    const program = join(folder, `${process.platform}-${process.arch}`, process.platform === "win32" ? "holdem.exe" : "holdem");
    if (existsSync(program) && existsSync(join(folder, "cache"))) return { folder, program };
  }
  return undefined;
}

export const hasSolver = (): boolean => files() !== undefined;

/** Why a native solve was not used. `no_solver` is a missing engine; `unsupported` a refusal or error; `timeout` no answer in time; `low_quality` an answer outside the engine's gap/torn checks. */
export type SolveMiss = "no_solver" | "unsupported" | "timeout" | "low_quality";

export type SolveOutcome = { solved: Solved; reason?: undefined } | { solved?: undefined; reason: SolveMiss };

/** A decision. Chips are the learner's own; the button acts first before the flop and last after it. */
export type Question = {
  big: number;
  /** The smaller of the two stacks, at the start of what `moves` tells. */
  stack: number;
  /** The hand of whoever is to act, as `AsKd`. */
  hand: string;
  board: readonly string[];
  /** A street each: `f`, `k`, `c`, and `b` or `r` with all of the bet on that street, as `r120`. The last is the one asked about, and the board's: `[]` if nobody has acted. */
  moves: readonly (readonly string[])[];
} & (
  | { small: number; ante?: number }
  /** From the street of the board on: the hands of the player who is first to act, then the button's, as `22+,AKs:0.5`. */
  | { pot: number; ranges: readonly [string, string] }
);

export interface Solved {
  /** 0 is before the flop, 3 the river. */
  street: number;
  moves: {
    move: string;
    /** How often it is made with all the hands the player may have here, and with this one. */
    all: number;
    often: number;
    /** Chips it wins on average, beside folding now. */
    worth: number | null;
  }[];
  /** What both players could still gain by playing perfectly against this, in percent of the pot, on the street where that is most. */
  off: number;
  /** Chips in the pot. */
  pot: number;
  /**
   * How often the solver would make the rarest of the moves that led here, roughly: with less time it is told less well. Below 0.1 it was
   * solved as made that often, so the hands assumed are a guess.
   */
  rare: number;
  /** After the flop: the last street with bets counted, 3 for all of them. The hand is solved as checked down after it. */
  betsTo?: number;
}

/** An answer further off than this, in percent of the pot, isn't one: it had too little time, and its best move may be the wrong one. */
const FAR = 10;
/** Nor is one whose mix is worth this much less than its own best move, as a part of the pot: that spot was hardly looked at. */
const TORN = 0.05;
/** It is asked to be done a little early: it finishes the round it is in. */
const PART = 0.8;

function isTorn({ moves, pot }: Solved): boolean {
  const best = Math.max(...moves.map((each) => each.worth ?? -Infinity));
  return !(best - moves.reduce((sum, each) => sum + each.often * each.worth!, 0) < TORN * pot);
}

/** Good play there, or nothing: with no solver for this computer, no decision there, or no good answer within `time` milliseconds. */
export function attemptSolve(question: Question, time: number, riverBets = false): Promise<SolveOutcome> {
  const ready = prepared(question);
  if (ready && ready.off <= FAR && !isTorn(ready)) return Promise.resolve({ solved: ready });
  const here = files();
  if (!here) return Promise.resolve({ reason: "no_solver" });
  return new Promise((resolve) => {
    let solver: ChildProcessByStdio<Writable, Readable, null>;
    try {
      // It looks for its data from where it is started.
      solver = spawn(here.program, [], { cwd: here.folder, env: riverBets ? { RAYON_NUM_THREADS: "4" } : {}, stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      return resolve({ reason: "unsupported" });
    }
    let text = "";
    let finished = false;
    const done = (found?: Solved, reason: SolveMiss = "timeout"): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      solver.kill("SIGKILL");
      resolve(found ? { solved: found } : { reason });
    };
    const timer = setTimeout(() => done(undefined, "timeout"), time);
    solver.on("error", () => done(undefined, "unsupported"));
    solver.stdin.on("error", () => done(undefined, "unsupported"));
    solver.stdout.setEncoding("utf8").on("data", (more: string) => (text += more));
    solver.on("close", () => {
      try {
        const found = JSON.parse(text) as Solved | { error: string };
        if ("error" in found) return done(undefined, "unsupported");
        if (found.off > FAR || isTorn(found)) return done(undefined, "low_quality");
        done(found);
      } catch {
        done(undefined, "timeout");
      }
    });
    solver.stdin.end(JSON.stringify({ ...question, river_bets: riverBets, seconds: (time / 1000) * PART }));
  });
}

/** Good play there, or nothing: with no solver for this computer, no decision there, or no good answer within `time` milliseconds. */
export async function solve(question: Question, time: number, riverBets = false): Promise<Solved | undefined> {
  return (await attemptSolve(question, time, riverBets)).solved;
}
