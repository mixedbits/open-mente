import data from "./charts.json" with { type: "json" };
import type { Draft } from "./build.ts";

type Entry = { actor: number; moves: [string, number][]; rows: number[][] };
export type Chart = { positions: string[]; hands: string[]; entries: Record<string, Entry>; gap: number };

// Draft order starts at the button, solver order starts left of the big blind.
// Use the actual draft, since the picture can omit one of nine players.
export function chart(draft: Draft) {
  const { game, seats, blinds, ante, log } = draft;
  const n = seats.length;
  if (game !== "holdem" || !blinds || n < 3 || n > 9 || ante || blinds[0] * 2 !== blinds[1] || seats.some((s) => s.stack !== blinds[1] * 100)) return;
  const [small, big] = blinds;
  const actor = log.length;
  if (actor >= n) return;
  const opened = log.findIndex((m) => m !== "f");
  if (opened !== -1 && (log[opened] !== "r" + 2.5 * big || log.slice(opened + 1).some((m) => m !== "f"))) return;
  const seat = seats[(actor + 3) % n]!;
  const hand = seat.cards;
  if (!hand) return;
  const table = (data as unknown as Chart[])[n - 3];
  if (!table) return;
  const { hands, entries } = table;
  const position = (at: number) => ["BB", "SB", "BTN", "CO"][n - 1 - at] ?? (at ? "UTG+" + at : "UTG");
  const entry = entries[opened === -1 ? String(actor) : opened + "-" + actor];
  if (!entry || entry.actor !== actor) return;
  const ranks = "AKQJT98765432";
  const label =
    [hand[0]!, hand[2]!].sort((a, b) => ranks.indexOf(a) - ranks.indexOf(b)).join("") +
    (hand[0] === hand[2] ? "" : hand[1] === hand[3] ? "s" : "o");
  const row = entry.rows[hands.indexOf(label)];
  if (!row) return;
  const moves = entry.moves.map(([name, to], i) => {
    const action = name === "raise" ? "raise to " + to + " BB" : name;
    return `${action} ${(row[2 * i]! / 10).toFixed(1)}% (${((row[2 * i + 1]! - row[1]!) / 1000).toFixed(3)} BB)`;
  });
  return `Preflop chart for ${seat.name} (${position(actor)}, ${label}), ${n} players, ${opened < 0 ? "unopened" : "facing " + position(opened) + " opening to 2.5 BB"}. Model: 100 BB each, no ante, no limps, 2.5 BB open and one 7.5 BB re-raise, calibrated postflop estimates including training rake. Frequencies (EV vs folding): ${moves.join(", ")}. These estimates cover preflop only.`;
}
