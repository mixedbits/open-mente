import type { Hand } from "./table.ts";

/** What tables say to each other: the position an open table shows, and what a reply points at on it. */
export type Told = { who: true } | { live: string; by: string } | { show: string[]; at: string };

export const ME = `${Date.now()} ${Math.random().toString(36).slice(2)}`;

export interface Talker {
  tell(data: Told): void;
  onTold(hear: (data: Told | null) => void): void;
}

/** Which table this is, whatever its title, marks or step: two copies of the same hand match. */
export function standingOf(hand: Hand): string {
  return JSON.stringify({ game: hand.game, frames: hand.frames, isTheirButton: hand.isTheirButton });
}

export const marked = (hand: Hand): string[] => (Array.isArray(hand.mark) ? hand.mark : []);
