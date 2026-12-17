/** Something a model made in a batch (PX2): practice problems, suggested resources. */
interface MadeInBatch {
  /** The record of the batch it was made in; null (or absent) when none was kept. */
  recordId?: number | null;
}

/**
 * The batch whose first thing is at `i` (PX2): its record, where the line of how it was made goes. Null for a thing
 * inside a batch, or one made before records were kept.
 */
export function batchStartingAt(items: readonly MadeInBatch[], i: number): number | null {
  const recordId = items[i]?.recordId ?? null;
  if (recordId === null) return null;
  if (items[i - 1]?.recordId === recordId) return null;
  return recordId;
}

/** Things in order, cut where a new batch starts: each with its batch's record (null for things before records). */
export function batchesOf<T extends MadeInBatch>(items: readonly T[]): { recordId: number | null; items: T[] }[] {
  const batches: { recordId: number | null; items: T[] }[] = [];
  for (const item of items) {
    const recordId = item.recordId ?? null;
    const last = batches.at(-1);
    if (last && last.recordId === recordId) last.items.push(item);
    else batches.push({ recordId, items: [item] });
  }
  return batches;
}
