import type { PracticeItem } from "../api.ts";

/**
 * The batch whose first problem is at `i` (PX2): its record, where the line of how it was made goes. Null for a
 * problem inside a batch, or one made before records were kept.
 */
export function batchStartingAt(items: readonly PracticeItem[], i: number): number | null {
  const recordId = items[i]?.recordId ?? null;
  if (recordId === null) return null;
  if (items[i - 1]?.recordId === recordId) return null;
  return recordId;
}
