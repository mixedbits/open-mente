import { exercise, exercises, grade } from "./exercises.ts";
import { practice } from "./practice.ts";
import { BASIC, facts } from "./coach.ts";
import { strategies, type Level } from "./levels.ts";
import { total } from "./rules.ts";
import { count as countOf, strategy } from "./strategy.ts";
import type { PluginRequest } from "@openmente/plugin-sdk";
import { cardsOnly, table } from "./table.ts";

function blocks(text: string) {
  const enclosed = [...text.matchAll(/^[ \t]*```interactive[ \t]*\r?\n([\s\S]*?)^[ \t]*```/gm)].map((m) => m[1]!);
  return (enclosed.length ? enclosed : [text]).filter((b) => /^\s*kind\s*:\s*blackjack\.table\s*$/im.test(b)).slice(0, 8);
}
export function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "facts": {
        const context = /Blackjack\[([^\]]+)\]/.exec(request.text)?.[1];
        const text = context?.replaceAll("|", "\n") ?? blocks(request.text).at(-1);
        const [, level, running, decks] = /Level\[(simple|count) (-?\d+) ([\d.]+)\]/.exec(context ? request.text : "") ?? [];
        const size = Number(/Shoe\[([1248])\]/.exec(context ? request.text : "")?.[1]) || undefined;
        return text ? facts(table(text).frames.at(!context && request.place === "tutor" ? 0 : -1)!, level ? { level: level as Level, running: Number(running), decks: Number(decks), size } : { ...BASIC, size }) : null;
      }
      case "tool": {
        if (request.name === "strategies") return strategies();
        const { block, step } = request.args;
        if (
          request.name !== "inspect" ||
          typeof block !== "string" ||
          typeof step !== "number" ||
          !Number.isSafeInteger(step)
        )
          return null;
        const frame = table(block).frames[step];
        return frame ? facts(frame) : null;
      }
      case "exercises":
        return exercises(request);
      case "grade":
        return request.kind === "table" && request.task === "decision" ? grade(request.description, request.answer) : null;
      case "ask": {
        const q = request.data as { question?: unknown; given?: unknown };
        if (typeof q?.question === "string") return grade(exercise(q.question).key, q.given);
        return practice(request.data);
      }
      case "read":
        table(request.text);
        return { block: request.text };
      case "still": {
        const t = table(String((request.description as { block: string }).block));
        return cardsOnly(t, t.frames.length - 1);
      }
      case "check": {
        const notes: string[] = [];
        const deals = blocks(request.text);
        for (const block of deals) {
          try {
            const t = table(block);
            if (deals.length !== 1 || !request.text.includes("```")) continue;
            const f = t.frames.at(-1)!;
            const [points, hiLo, moves] = [total(f.hands[0]!.cards).value, countOf(f), strategy(f)];
            for (const raw of request.text.split(/\r?\n/)) {
              const line = raw.trim().replace(/\.$/, "");
              const hand = /^player total:\s*(\d+)$/i.exec(line);
              const count = /^hi-lo:\s*([+-]?\d+)$/i.exec(line);
              const basic = /^basic strategy:\s*(hit|stand|split|double|surrender)$/i.exec(line);
              if (hand && f.hands.length === 1 && Number(hand[1]) !== points)
                notes.push("Player total is " + points + ".");
              if (count && Number(count[1]) !== hiLo) notes.push("Hi-Lo from zero is " + hiLo + ".");
              if (basic && moves.length && !moves.includes(basic[1]!.toLowerCase()))
                notes.push("Basic strategy here is " + moves.join(" or ") + ".");
              if (notes.length >= 5) break;
            }
          } catch (error) {
            notes.push("Blackjack. " + (error as Error).message);
          }
        }
        return notes.length ? { ok: false, notes: notes.slice(0, 5) } : { ok: true };
      }
    }
  } catch {
    return null;
  }
  return null;
}
