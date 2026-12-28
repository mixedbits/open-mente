import { advice } from "./tutor.ts";
import { EXTENDED_SOLVE_LIMIT_MS, TOOL_SOLVE_LIMIT_MS, TUTOR_SOLVE_LIMIT_MS } from "./solver-limits.ts";
import { numeric, oneOf } from "@openmente/simulation-sdk/grading";
import { decision, claims } from "./decision.ts";
import { tutorFactsStep } from "./multiway.ts";
import { build } from "./build.ts";
import { equity, rangeEquity } from "./equity.ts";
import { tables, inspect, callEv } from "./model.ts";
import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { questions, checkQuestion } from "./questions.ts";
import { position } from "./position.ts";
import { practice } from "./practice.ts";
import { strategy } from "./strategy.ts";
import { BLOCK, draw, presentation, readTable } from "./table.ts";

const SOLUTION =
  "Calling costs 50 and makes the final pot 150. Break-even equity is 50 ÷ 150, or 33⅓%. Under the exercise’s equilibrium assumption, either call or fold earns full credit.";
const KEY = "river-call-v1";
const exercise: Exercise = {
  ask: "At the river, the opponent bets their remaining 50 chips into 50. Assuming an equilibrium betting range for this spot, choose call or fold and enter the break-even equity as a percentage.",
  block: BLOCK,
  key: KEY,
  answer: "call / 33.3%",
  solution: SOLUTION,
  hints: ["Compare what you pay with the final pot including your call."],
  difficulty: 2,
};

export function grade(answer: unknown) {
  if (typeof answer !== "string" || answer.length > 60) return null;
  const parts = /^([a-z]+)\s*\/\s*(\d{1,3}(?:\.\d{1,8})?)\s*%?$/i.exec(answer.trim());
  if (!parts || oneOf(parts[1]!.toLowerCase(), ["call", "fold"]) !== 1) return null;
  const equity = Number(parts[2]);
  if (equity > 100) return null;
  const breakEven = (100 * position.call) / (position.pot + position.call);
  const score = numeric(equity, breakEven, 0.1);
  return score === null ? null : { score, feedback: SOLUTION };
}

export function answer(request: PluginRequest) {
  try {
    switch (request.method) {
      case "read":
        if (request.kind !== "table") return null;
        return readTable(request.text).drill ? { spot: KEY } : { block: request.text };
      case "still": {
        if (request.kind !== "table") return null;
        const desc = request.description as { spot?: unknown; block?: unknown } | null;
        if (typeof desc?.block === "string") {
          const table = readTable(desc.block);
          if (table.drill) return null;
          // The host displays this picture before the replay loads.
          return presentation(table.hand, 0).still;
        }
        if (desc?.spot !== KEY) return null;
        return {
          svg: draw(),
          words:
            "Your cards are K♣ Q♣. The river board is K♠ 9♦ 7♣ 4♥ 2♠. The pot is 100 chips and it costs 50 to call.",
        };
      }
      case "check": {
        const notes = [];
        for (const block of tables(request.text)) {
          try {
            readTable(block);
          } catch (error) {
            notes.push(("Poker table. " + (error as Error).message).slice(0, 300));
          }
          if (notes.length >= 5) break;
        }
        if (!notes.length) notes.push(...claims(request.text));
        return notes.length ? { ok: false, notes } : { ok: true };
      }
      case "facts": {
        const block = tables(request.text).at(-1);
        if (!block) return null;
        const table = readTable(block);
        if (!table.drill && table.hand.frames[0]!.seats.length > 2) {
          const step = request.place === "tutor" ? tutorFactsStep(table.hand) : -1;
          return decision(block, step);
        }
        return inspect(block, request.place === "tutor" ? 0 : -1);
      }
      case "tool": {
        const a = request.args;
        if (request.name === "solve-spot" && typeof a.block === "string" && typeof a.step === "number" && Number.isInteger(a.step))
          return advice(a.block, a.step, TOOL_SOLVE_LIMIT_MS).catch(() => null);
        if (
          request.name === "range-equity" &&
          typeof a.hero === "string" &&
          typeof a.range === "string" &&
          typeof a.board === "string" &&
          typeof a.dead === "string"
        )
          return rangeEquity(a.hero, a.range, a.board, a.dead);
        if (
          request.name === "equity" &&
          typeof a.game === "string" &&
          typeof a.hands === "string" &&
          typeof a.board === "string" &&
          typeof a.dead === "string"
        )
          return equity(a.game, a.hands, a.board, a.dead);
        if (
          (request.name === "inspect-table" || request.name === "decision") &&
          typeof a.block === "string" &&
          typeof a.step === "number" &&
          Number.isInteger(a.step)
        )
          return request.name === "decision" ? decision(a.block, a.step) : inspect(a.block, a.step);
        if (
          request.name === "call-ev" &&
          typeof a.pot === "number" &&
          typeof a.cost === "number" &&
          typeof a.equity === "number"
        )
          return callEv(a.pot, a.cost, a.equity);
        return null;
      }
      case "exercises":
        if (request.kind !== "table" || request.task !== "river-decision" || request.count < 1) return [];
        if (request.topics.some(topic => ["poker call cost", "poker hand rankings", "omaha hi lo split pots"].includes(topic)))
          return questions(request.topics, request.avoid, request.count, request.difficulty);
        return request.avoid.includes(BLOCK) ? [] : [exercise];
      case "grade":
        if (request.kind !== "table" || request.task !== "river-decision") return null;
        return request.description === KEY ? grade(request.answer) : checkQuestion(request.description, request.answer);
      case "ask": {
        const data = request.data as { spot?: unknown; given?: unknown; action?: unknown; hand?: unknown; block?: unknown; step?: unknown } | null;
        if (request.kind !== "table") return null;
        if (data?.action === "solve" && typeof data.block === "string" && typeof data.step === "number" && Number.isInteger(data.step))
          return advice(data.block, data.step, request.extended ? EXTENDED_SOLVE_LIMIT_MS : TUTOR_SOLVE_LIMIT_MS, request.extended).catch(() => null);
        if (data?.action === "build") return build(data.hand);
        if (data?.spot !== KEY) {
          const reply = practice(data);
          return reply instanceof Promise ? reply.catch(() => null) : reply;
        }
        const result = grade(data.given);
        return result ? { ...result, strategy } : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}
