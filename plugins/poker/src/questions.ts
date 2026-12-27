import { response } from "./response.ts";
import type { Exercise } from "@openmente/plugin-sdk";
import rows from "./questions.json" with { type: "json" };

export function questions(topics: string[], avoid: string[], count: number, difficulty: number): Exercise[] {
  const available: Exercise[] = [];
  for (const { key, block, topic, answer, solution } of rows) {
    if (!topics.includes(topic) || avoid.includes(block)) continue;
    const price = topic === "poker call cost";
    const winner = topic === "poker hand rankings";
    const ask = price
      ? "How many more chips must B put in to call?"
      : winner
        ? "Who wins this Hold’em showdown? Enter A, B or Tie."
        : "At this Omaha Hi/Lo showdown, how many chips does A receive in total? Eight or better qualifies for low.";
    const hint = price
      ? "Subtract the chips B already posted from the raise total."
      : winner
        ? "Compare the best five cards each seat can make, including kickers."
        : "Use exactly two hole cards and three board cards for each half. A tie divides that half again.";
    available.push({ key, block, ask, answer, solution, hints: [hint], difficulty: price ? 1 : winner ? 2 : 3 });
  }
  return available.sort((a, b) => Math.abs(a.difficulty - difficulty) - Math.abs(b.difficulty - difficulty)).slice(0, count);
}

export function checkQuestion(key: unknown, value: unknown) {
  const row = rows.find((r) => r.key === key);
  if (!row || typeof value !== "string" || value.length > 20) return null;
  const given = response(row.topic === "poker hand rankings", value);
  if (!given) return null;
  return { score: Number(given.toLowerCase() === row.answer.toLowerCase()), feedback: row.solution };
}
