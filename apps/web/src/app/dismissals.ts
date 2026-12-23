import type { QueueItem } from "../api.ts";

/** Which queue items' toasts were dismissed, and in what state: kept on this computer, so reopening the app doesn't bring them back. */
export type Dismissals = ReadonlyMap<string, QueueItem["state"]>;

const KEY = "openmente.queueDismissed";
const STATES: readonly QueueItem["state"][] = ["waiting", "building", "ready", "failed"];

/** Where dismissals are kept: the app's local storage, when it can be used. */
interface DismissalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function storage(): DismissalStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** The dismissals kept from before; none when there are none or what is kept can't be read. */
export function readDismissals(from: DismissalStorage | null = storage()): Dismissals {
  const kept = new Map<string, QueueItem["state"]>();
  try {
    const parsed: unknown = JSON.parse(from?.getItem(KEY) ?? "[]");
    if (!Array.isArray(parsed)) return kept;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [id, state] = entry as unknown[];
      if (typeof id !== "string" || !STATES.includes(state as QueueItem["state"])) continue;
      kept.set(id, state as QueueItem["state"]);
    }
  } catch {
    // Broken: as if nothing was dismissed.
  }
  return kept;
}

/** Keep the dismissals as they are now. A failure to write loses nothing but this. */
export function writeDismissals(dismissals: Dismissals, to: DismissalStorage | null = storage()): void {
  try {
    to?.setItem(KEY, JSON.stringify([...dismissals]));
  } catch {
    // Storage full or unavailable: the toast just comes back next time.
  }
}

const NOT_NOW = "openmente.notNow";

/** What was offered once and answered with Not now (a plugin for a goal, a version of the app): kept on this computer, so it isn't offered again. */
export function isNotNow(offer: string, from: DismissalStorage | null = storage()): boolean {
  return notNow(from).includes(offer);
}

export function sayNotNow(offer: string, to: DismissalStorage | null = storage()): void {
  try {
    to?.setItem(NOT_NOW, JSON.stringify([...notNow(to).filter((each) => each !== offer), offer].slice(-200)));
  } catch {
    // It is offered again next time.
  }
}

function notNow(from: DismissalStorage | null): string[] {
  try {
    const parsed: unknown = JSON.parse(from?.getItem(NOT_NOW) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((each) => typeof each === "string") : [];
  } catch {
    return [];
  }
}
