import type { PluginRequest } from "@openmente/plugin-sdk";
import { NAMES, readBlock, Unreadable } from "./block.ts";
import { chart, growthTrace, growthWords, isGrowth, readGrowth, sizesOf } from "./growth.ts";
import { exercises, grade, hasAsk, questionIn } from "./questions.ts";
import { picture, stateOf, wordsOf } from "./picture.ts";
import { runOf } from "./runs.ts";

/** What a model is told of a whole run: its end first, then each step, without the comparisons when they don't all fit. */
export function trace(block: string): string {
  const asked = readBlock(block);
  const run = runOf(asked);
  const { steps, result } = run;
  const table = "operations" in asked || steps.at(-1)!.grid ? `At the end: ${stateOf(run, steps.length - 1)} ` : "";
  const head = `${result ? `${!("operations" in asked) ? "Result" : asked.run === "queue" || asked.run === "heap" ? "Each pop" : "Each get"}: ${result}. ` : ""}${table}${Object.entries(steps.at(-1)!.counts).map(([name, n]) => `${name}: ${n}`).join(", ")}. ${steps.length} steps.`;
  const said = steps.map(({ say }, i) => ({ line: `${i + 1}. ${say}` }));
  // As the app measures it: as JSON, where a new line and a quote take two.
  const room = 2300 - JSON.stringify(head).length;
  const size = (lines: typeof said) => lines.reduce((sum, { line }) => sum + JSON.stringify(line).length, 0);
  let left = size(said) <= room ? said : said.filter(({ line }) => !/^\d+\. Is /.test(line));
  const isShort = left.length < said.length;
  let more = 0;
  while (size(left) > room) {
    left = left.slice(0, -1);
    more++;
  }
  return [head, ...(isShort ? ["Comparisons left out."] : []), ...left.map(({ line }) => line), ...(more ? [`${more} more left out.`] : [])].join("\n");
}

const blocksIn = (text: string) =>
  [...text.matchAll(/^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm)].map((m) => m[1]!).filter((block) => /^\s*kind\s*:\s*algorithms\.(run|growth)\s*$/im.test(block));

export function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "read":
        if (request.kind === "growth") readGrowth(request.text);
        else if (hasAsk(request.text)) questionIn(request.text);
        else readBlock(request.text);
        return { block: request.text };
      // How it starts: a figure in a question mustn't show how it ends, and this one stands there until its page has drawn.
      case "still": {
        const block = String((request.description as { block?: unknown } | null)?.block);
        if (request.kind === "growth") {
          const growth = readGrowth(block);
          const n = sizesOf(growth).at(-1)!;
          return { svg: chart(growth, growth.order, n, 480, false), words: growthWords(growth, growth.order, n) };
        }
        const asked = readBlock(block);
        const run = runOf(asked);
        return { svg: picture(asked, run, 0, 480, false, true), words: `${NAMES[asked.run]}, at its start. ${wordsOf(run, 0)}` };
      }
      case "exercises":
        return exercises(request);
      case "grade":
        return request.kind === "run" && request.task === "predict" ? grade(request.description, request.answer) : null;
      case "tool": {
        if (request.name !== "trace") return null;
        const block = String(request.args["block"]);
        return isGrowth(block) || /^\s*runs\s*:/im.test(block) ? growthTrace(block) : trace(block);
      }
      case "check": {
        const notes = blocksIn(request.text).flatMap((block) => {
          const kind = isGrowth(block) ? "growth" : "run";
          try {
            if (kind === "growth") {
              readGrowth(block);
              return [];
            }
            readBlock(block);
            return hasAsk(block) ? ["algorithms.run: The row ask is only for the plugin's own questions: leave it out."] : [];
          } catch (error) {
            return [`algorithms.${kind}: ${(error as Error).message}`.slice(0, 300)];
          }
        });
        return notes.length ? { ok: false, notes: notes.slice(0, 5) } : { ok: true };
      }
    }
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    // The model can put its rows right; a figure that can't be read isn't one.
    return request.method === "tool" ? error.message : null;
  }
  return null;
}
