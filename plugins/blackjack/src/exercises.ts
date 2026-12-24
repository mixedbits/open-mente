import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { total } from "./rules.ts";
import { count, strategy } from "./strategy.ts";
import { table, type Question } from "./table.ts";

export function exercise(block: string, difficulty: Exercise["difficulty"] = 2): Exercise {
  const t = table(block),
    frame = t.frames.at(-1)!,
    q = t.question;
  if (!q) throw Error("Missing blackjack question.");
  const hand = frame.hands.find((h) => !h.done) ?? frame.hands[0]!;
  const { value, soft } = total(hand.cards);
  const answers = q === "action" ? strategy(frame) : [String(q === "total" ? value : count(frame))];
  const answer = answers[0]!;
  const ask =
    q === "total"
      ? "What is the player's total?"
      : q === "count"
        ? "Starting from zero, what is the Hi-Lo count of all exposed cards?"
        : "Which move has the best expected chip return with independent rank draws? Dealer stands on soft 17. No peek, all bets at risk, early surrender, double after splitting and one split. Split aces get one card each.";
  const hint =
    q === "total"
      ? "Face cards count ten. Start each ace at eleven and reduce it to one if needed."
      : q === "count"
        ? "Add one for 2–6, subtract one for tens, face cards and aces. Skip the hole card."
        : "Check for a pair, then decide if an ace still counts eleven. Compare your total with the dealer upcard.";
  const solution =
    q === "total"
      ? hint + " " + hand.cards.join(" ") + " makes " + (soft ? "soft " : "") + answer + "."
      : q === "count"
        ? hint +
          " Count " +
          [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)].join(" ") +
          " for a total of " +
          answer +
          "."
        : "With " +
          hand.cards.join(" ") +
          " against " +
          frame.dealer[0] +
          ", " +
          answers.join(" or ") +
          " gives the highest expected return under the stated rules.";
  return { ask, block, key: { version: 1, q, answers, solution }, answer, solution, hints: [hint], difficulty };
}
const aliases: Record<string, string> = {
  h: "hit",
  s: "stand",
  d: "double",
  "double down": "double",
  p: "split",
  r: "surrender",
};
export function grade(key: unknown, given: unknown) {
  const k = key as { version: number; q: Question; answers: string[]; solution: string };
  if (
    k?.version !== 1 ||
    !["total", "count", "action"].includes(k.q) ||
    !Array.isArray(k.answers) ||
    !k.answers.length ||
    typeof k.solution !== "string" ||
    typeof given !== "string" ||
    given.length > 50
  )
    return null;
  const raw = given.trim().toLowerCase().replaceAll("−", "-").replace(/\s+/g, " ");
  let value: string;
  if (k.q === "action") {
    value = Object.hasOwn(aliases, raw) ? aliases[raw]! : raw;
    if (!["hit", "stand", "double", "split", "surrender"].includes(value)) return null;
  } else {
    if (!/^[+-]?\d{1,3}$/.test(raw)) return null;
    value = String(Number(raw));
  }
  return { score: k.answers.includes(value) ? 1 : 0, feedback: k.solution };
}

type Request = Extract<PluginRequest, { method: "exercises" }>;
export function exercises(req: Request) {
  if (req.kind !== "table" || req.task !== "decision" || !Number.isInteger(req.count) || req.count < 1) return [];
  const q: Question = req.topics.some((t) => /count|hi.lo/i.test(t))
    ? "count"
    : req.topics.some((t) => /total/i.test(t))
      ? "total"
      : "action";
  const difficulty = req.difficulty === 1 ? 1 : req.difficulty === 3 ? 3 : 2;
  const result: Exercise[] = [],
    seen = new Set(req.avoid.map((s) => s.trim()));
  const hands =
    difficulty === 1
      ? ["Ts7c", "5d6s", "9c7h", "Ks3h", "9h2d", "8s9d", "8c4d", "Td9h"]
      : difficulty === 2
        ? ["As7d", "8d8h", "As6h", "9d9s", "5h5s", "Ah3d", "Ts6c", "4c4d"]
        : ["AsAc", "Ac8h", "2s2d", "7d7h", "6c6h", "3h3s", "As4d", "9d7c"];
  const upcards = ["6d", "Th", "As", "9c", "3d", "7s", "4h", "2c", "8s", "5h"];
  // Vary the upcard within a short practice set while covering all 80 deals.
  for (let offset = 0; offset < upcards.length; offset++)
    for (const [i, player] of hands.entries()) {
      const dealer = upcards[(i + offset) % upcards.length]!;
      const block = [
        "kind: blackjack.table",
        "title: Blackjack practice",
        "dealer: " + dealer,
        "player: " + player,
        "ask: " + q,
      ].join("\n");
      if (seen.has(block)) continue;
      result.push(exercise(block, difficulty));
      if (result.length >= Math.min(req.count, 32)) return result;
    }
  return result;
}
