#!/usr/bin/env node
/**
 * The sketchbook for an agent with a shell: `sketch help` prints the language, `sketch draw [file|-]` reads a
 * sketch and prints its still SVG. The text only goes through `read` and `still`; nothing in it is run.
 */
import { readFileSync } from "node:fs";
import { type Problem, read, type Scene, SKETCH_HELP, still } from "../src/index.ts";

const USAGE = "Usage: sketch help          print the sketch language\n       sketch draw [file|-]  read a sketch (a file, or stdin) and print its SVG\n";

/** What a run prints and how it ends. */
export interface Outcome {
  stdout: string;
  stderr: string;
  code: number;
}

/** The sketch's text: from the file named, or from stdin when there is none or it is `-`. */
function readSource(source: string | undefined): string {
  if (source === undefined || source === "-") return readFileSync(0, "utf8");
  return readFileSync(source, "utf8");
}

function noteLines(problems: Problem[]): string {
  return problems.map((p) => `line ${p.line}: ${p.message}\n`).join("");
}

/** Flat shapes, or solids (a 3D sketch has no flat items). */
function hasSomethingToDraw(scene: Scene): boolean {
  const solids = scene.three?.solids.length ?? 0;
  return scene.items.length > 0 || solids > 0;
}

function draw(text: string): Outcome {
  const scene = read(text);
  const notes = noteLines(scene.problems);
  if (!hasSomethingToDraw(scene)) return { stdout: "", stderr: `${notes}Nothing could be drawn.\n`, code: 1 };
  return { stdout: `${still(scene).svg}\n`, stderr: notes, code: 0 };
}

/** One run of the command, given its arguments (after `sketch`) and a way to read the sketch's text. */
export function run(args: string[], readText: (source: string | undefined) => string = readSource): Outcome {
  const [command, source] = args;
  if (command === "help") return { stdout: `${SKETCH_HELP}\n`, stderr: "", code: 0 };
  if (command !== "draw") return { stdout: "", stderr: USAGE, code: 2 };
  let text: string;
  try {
    text = readText(source);
  } catch (error) {
    return { stdout: "", stderr: `Can't read ${source}: ${(error as Error).message}\n`, code: 1 };
  }
  return draw(text);
}

if (import.meta.main) {
  const outcome = run(process.argv.slice(2));
  process.stdout.write(outcome.stdout);
  process.stderr.write(outcome.stderr);
  process.exitCode = outcome.code;
}
