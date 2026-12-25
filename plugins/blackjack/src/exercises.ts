import type { Exercise, PluginRequest } from "@openmente/plugin-sdk";
import { randomInt } from "node:crypto";
import { cardsFor, reason, SPOTS, spotOf } from "./coach.ts";
import { total } from "./rules.ts";
import { count, returns, RULES, strategy } from "./strategy.ts";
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
        : "Which move is basic strategy here? " + RULES;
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
        : "Basic strategy with " + hand.cards.join(" ") + " against " + frame.dealer[0] + " is " + answers.join(" or ") + ". " + reason(frame);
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
  // The level's kinds of hand in any order; for a count or a total there is no end of them.
  const spots = q === "action" ? shuffled(LEVELS[difficulty]) : [];
  for (let tries = 0; tries < 400 && result.length < Math.min(req.count, 32); tries++) {
    const spot = spots[tries];
    if (q === "action" && !spot) break;
    const block = ["kind: blackjack.table", "title: Blackjack practice", ...(spot ? dealt(spot) : drawn(difficulty)), "ask: " + q].join("\n");
    // The same kind of hand in other suits is the same question.
    const same = q === "action" ? [...seen].some((s) => alike(s) === alike(block)) : seen.has(block);
    if (same) continue;
    seen.add(block);
    result.push(exercise(block, difficulty));
  }
  return result;
}

const SUITS = "cdhs";
const random = () => randomInt(2 ** 32) / 2 ** 32;
const suited = (rank: string) => rank + SUITS[randomInt(4)];
function shuffled<T>(list: readonly T[]): T[] {
  return list.map((value) => [random(), value] as const).sort((a, b) => a[0] - b[0]).map(([, value]) => value);
}
function dealt(spot: string): string[] {
  const { player, dealer } = cardsFor(spot, random)!;
  return ["dealer: " + suited(dealer), "player: " + player.map(suited).join("")];
}
/** What a written deal asks about: the kind of hand and the dealer's card. */
function alike(block: string): string {
  try {
    return spotOf(table(block).frames.at(-1)!);
  } catch {
    return "";
  }
}

/** Every kind of hand worth asking about, by how much the best move is better than the next: the closest are the hardest. */
const LEVELS = (() => {
  const levels: { 1: string[]; 2: string[]; 3: string[] } = { 1: [], 2: [], 3: [] };
  for (const spot of SPOTS) {
    const { player, dealer } = cardsFor(spot, () => 0)!;
    const [best, next] = returns({ dealer: [dealer + "c"], hands: [{ cards: [player[0] + "d", player[1] + "h"], bet: 1, done: false, surrendered: false }], action: "" });
    const margin = Math.abs(best!.value - next!.value);
    levels[margin > 0.15 ? 1 : margin > 0.05 ? 2 : 3].push(spot);
  }
  return levels;
})();

/** A hand to add up or to count: two cards at first, then drawn to with small ones, with an ace to think about. */
function drawn(difficulty: 1 | 2 | 3): string[] {
  const ranks = Array.from("23456789TJQKA");
  const pick = (from: readonly string[]) => suited(from[randomInt(from.length)]!);
  for (;;) {
    const cards = [pick(difficulty === 1 ? ranks : ["A", ..."23456"]), pick(ranks)];
    const more = difficulty === 1 ? 0 : difficulty === 2 ? 2 : 3 + randomInt(2);
    while (cards.length < 2 + more) cards.push(pick(["A", ..."2345678"]));
    if (cards.some((_, n) => n > 0 && total(cards.slice(0, n + 1)).value >= 21)) continue;
    return ["dealer: " + pick(ranks), "player: " + cards.slice(0, 2).join(""), ...(more ? ["moves: " + cards.slice(2).map((c) => "h" + c).join(" ")] : [])];
  }
}
