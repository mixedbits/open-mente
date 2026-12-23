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
