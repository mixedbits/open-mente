import { adjacent, current, ended, group, play, read, turn, type Game } from "./rules.ts";
import type { Candidate } from "./engine.ts";

export type Question = { kind: "capture" | "escape"; target: string } | { kind: "best" };
export function promptFor(q: Question) {
  if (q.kind === "best") return "Find a strong continuation.";
  return q.kind === "capture"
    ? "Capture the group at " + q.target + "."
    : "Give the group at " + q.target + " at least two liberties.";
}
export function solves(after: Game, q: Exclude<Question, { kind: "best" }>) {
  return q.kind === "capture"
    ? !current(after).has(q.target)
    : group(after.size, current(after), q.target).liberties.size >= 2;
}
export function lesson(text: string): { game: Game; question?: Question } {
  if (typeof text !== "string" || text.length > 4000) throw Error("Invalid board.");
  const rows = text.split(/\r?\n/);
  const i = rows.findIndex((row) => /^\s*ask\s*:/i.test(row));
  if (i < 0) return { game: read(text) };
  const ask = rows.splice(i, 1)[0]!.split(/:\s*/).slice(1).join(":").trim().toLowerCase();
  const game = read(rows.join("\n"));
  if (game.mark.length) throw Error("Remove hint marks from the question.");
  if (ended(game) || game.moves.length >= 800) throw Error("Ask before the end of a line.");
  if (ask === "best") return { game, question: { kind: "best" } };
  const found = /^(capture|escape)\s+([a-t]\d{1,2})$/.exec(ask);
  if (!found) throw Error("Ask for capture, escape or best.");
  const target = found[2]!.toUpperCase(),
    kind = found[1] === "capture" ? "capture" : "escape";
  const stones = current(game);
  if (!stones.has(target) || (turn(game) === stones.get(target)) !== (kind === "escape"))
    throw Error("Check the target and side to move.");
  const { liberties, chain } = group(game.size, stones, target);
  if (liberties.size !== 1) throw Error("The target group must be in atari.");
  const question = { kind, target } as const;
  // Extending or capturing a neighbouring chain are the only ways to gain liberties in one move.
  const choices = new Set(liberties),
    checked = new Set<string>();
  if (kind === "escape")
    for (const p of chain)
      for (const n of adjacent(game.size, p)) {
        if (checked.has(n) || !stones.has(n) || chain.has(n)) continue;
        const enemy = group(game.size, stones, n);
        enemy.chain.forEach((q) => checked.add(q));
        if (enemy.liberties.size === 1) enemy.liberties.forEach((q) => choices.add(q));
      }
  for (const p of choices) {
    try {
      if (solves(play(game, p), question)) return { game, question };
    } catch {
      /* Illegal due to ko or suicide. */
    }
  }
  throw Error("This question has no legal solution.");
}

export function judge(lines: Candidate[], p: string) {
  // Require support for both sides of the gap. Never call an unsearched move wrong.
  const top = lines[0],
    answer = lines.find((item) => item.move === p);
  if (!top || !answer || top.visits < 12 || answer.visits < 4) return null;
  if (lines.some((item) => item.lead > top.lead + 0.5)) return null;
  const alternatives = lines.filter((item) => top.lead - item.lead > 0.5);
  if (!alternatives.some((item) => item.visits >= 4) || alternatives.some((item) => top.lead - item.lead < 2)) return null;
  return top.lead - answer.lead <= 0.5;
}
