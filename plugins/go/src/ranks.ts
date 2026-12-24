/** The ranks an opponent can have, from 20 kyu, who has just learned, to 9 dan. In KataGo's own names. */
export const RANKS: readonly string[] = [...Array.from({ length: 20 }, (_, k) => `${20 - k}k`), ...Array.from({ length: 9 }, (_, k) => `${k + 1}d`)];

/** What a rank is like, roughly, for who doesn't know them. */
export function rankInWords(rank: string): string {
  const n = Number.parseInt(rank, 10);
  if (rank.endsWith("d")) return `${n} dan, ${n >= 7 ? "as strong as they come" : n >= 4 ? "very strong" : "strong club player"}`;
  return `${n} kyu, ${n >= 18 ? "has just learned" : n >= 13 ? "beginner" : n >= 8 ? "casual player" : n >= 4 ? "club player" : "good club player"}`;
}
