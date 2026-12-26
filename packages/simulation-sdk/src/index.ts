/** Position in an existing nonempty list of frames. Only the position is saved. */
export function replay(length: number, saved?: unknown) {
  if (!Number.isSafeInteger(length) || length < 1) throw new RangeError("Expected at least one frame");
  const step = (saved as { step?: unknown } | null)?.step;
  let index = typeof step === "number" && Number.isInteger(step) && step >= 0 && step < length ? step : 0;
  return {
    get length() {
      return length;
    },
    seek(step: number) {
      if (Number.isInteger(step) && step >= 0 && step < length) index = step;
    },
    get index() {
      return index;
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index < length - 1;
    },
    undo() {
      if (index > 0) index--;
    },
    redo() {
      if (index < length - 1) index++;
    },
    reset() {
      index = 0;
    },
    snapshot() {
      return { step: index };
    },
  };
}

function validSeed(seed: unknown): seed is number {
  return typeof seed === "number" && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}

/** Reproduce Poker's sampling stream. Only for public experiments. */
export function randomStream(seed: number) {
  if (!validSeed(seed)) throw new RangeError("Expected an unsigned 32-bit seed");
  return {
    next() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    },
    snapshot() {
      return seed;
    },
  };
}
