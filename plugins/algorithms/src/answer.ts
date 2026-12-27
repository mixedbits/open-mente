import type { PluginRequest } from "@openmente/plugin-sdk";
import { NAMES, readBlock, Unreadable } from "./block.ts";
import { blank, blankWords, growthTrace, isGrowth, readGrowth } from "./growth.ts";
import { isInterview, readInterview } from "./interview.ts";
import { exercises, grade, hasAsk, questionIn } from "./questions.ts";
import { picture, stateOf, wordsOf } from "./picture.ts";
import { runOf } from "./runs.ts";
import { colors } from "./theme.ts";
import { text } from "./tiles.ts";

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

const { surface, line, text: ink, muted } = colors(false);
/** Interview practice deals its cards when it is opened: the picture says only what it is. */
const INTERVIEW = {
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 120" font-family="ui-sans-serif,system-ui,sans-serif"><rect x="1" y="1" width="478" height="118" rx="12" fill="${surface}" stroke="${line}"/>${text(20, 34, 16, ink, "Interview practice", 'font-weight="650"')}${["Name the pattern that fits a problem", "Say what it costs", "Find the input that breaks the code"].map((said, i) => text(20, 60 + 20 * i, 13, muted, said)).join("")}</svg>`,
  words: "Interview practice: name the pattern that fits a problem and what it costs, and find the input that breaks a piece of code.",
};

const blocksIn = (text: string) =>
  [...text.matchAll(/^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm)].map((m) => m[1]!).filter((block) => /^\s*kind\s*:\s*algorithms\.(run|growth|interview)\s*$/im.test(block));

export function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "read":
        if (request.kind === "growth") readGrowth(request.text);
        else if (request.kind === "interview") readInterview(request.text);
        else if (hasAsk(request.text)) questionIn(request.text);
        else readBlock(request.text);
        return { block: request.text };
      // How it starts: a figure in a question mustn't show how it ends, and this one stands there until its page has drawn.
      case "still": {
        const block = String((request.description as { block?: unknown } | null)?.block);
        if (request.kind === "growth") {
          const growth = readGrowth(block);
          return { svg: blank(growth, 480, false), words: blankWords(growth) };
        }
        if (request.kind === "interview") {
          readInterview(block);
          return INTERVIEW;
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
          const kind = isGrowth(block) ? "growth" : isInterview(block) ? "interview" : "run";
          try {
            if (kind === "growth") {
              readGrowth(block);
              return [];
            }
            if (kind === "interview") {
              readInterview(block);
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
