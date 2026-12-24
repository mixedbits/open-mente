import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { position } from "./position.ts";
import { strategy } from "./strategy.ts";
import { BLOCK, draw, readTable } from "./table.ts";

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
  const parts = /^(call|fold)\s*\/\s*(\d{1,3}(?:\.\d{1,8})?)\s*%?$/i.exec(answer.trim());
  if (!parts) return null;
  const equity = Number(parts[2]);
  if (equity > 100) return null;
  const breakEven = (100 * position.call) / (position.pot + position.call);
  const correct = Math.abs(equity - breakEven) <= 0.1;
  return { score: correct ? 1 : 0, feedback: SOLUTION };
}

export function answer(request: PluginRequest) {
  switch (request.method) {
    case "read":
      return request.kind === "table" && readTable(request.text) ? { spot: KEY } : null;
    case "still":
      if (request.kind !== "table" || (request.description as { spot?: unknown } | null)?.spot !== KEY) return null;
      return {
        svg: draw(),
        words:
          "Your cards are K♣ Q♣. The river board is K♠ 9♦ 7♣ 4♥ 2♠. The pot is 100 chips and it costs 50 to call.",
      };
    case "exercises":
      if (request.kind !== "table" || request.task !== "river-decision" || request.count < 1) return [];
      return request.avoid.some(readTable) ? [] : [exercise];
    case "grade":
      return request.kind === "table" && request.task === "river-decision" && request.description === KEY
        ? grade(request.answer)
        : null;
    case "ask": {
      const data = request.data as { spot?: unknown; given?: unknown } | null;
      if (request.kind !== "table" || data?.spot !== KEY) return null;
      const result = grade(data.given);
      return result ? { ...result, strategy } : null;
    }
  }
  return null;
}
