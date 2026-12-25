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

/** Spread neighboring seeds apart: this stream's first draws from 1, 2 and 3 are nearly the same. */
function scatter(seed: number) {
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  return (seed ^ (seed >>> 16)) >>> 0;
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

export interface Experiment<State> {
  /** Include the plugin, experiment, configuration and rules version in this key. */
  key: string;
  initial: State;
  /** A synchronous, deterministic transition. Reject illegal actions with undefined. */
  advance(state: State, action: string, random: () => number): State | undefined;
}

const MAX_ACTIONS = 256;
// Count JSON escapes so 256 actions and metadata fit the host’s 40,000-character keep limit.
function validText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && JSON.stringify(value).length <= 130;
}
type Snapshot = { version: 1; key: string; seed: number; actions: string[]; step: number };

/** A small public experiment. Keep private data and expensive engine state in the worker. */
export function simulation<State>(experiment: Experiment<State>, seed: number) {
  const { key, advance } = experiment;
  if (!validText(key) || !validSeed(seed)) throw new RangeError("Invalid experiment key or seed");
  const initial = structuredClone(experiment.initial);
  function start() {
    return { states: [{ value: initial, seed: scatter(seed) }], actions: [] as string[], step: 0 };
  }
  let history = start();

  function append(target: typeof history, action: string) {
    if (target.step >= MAX_ACTIONS || !validText(action)) return false;
    const current = target.states[target.step]!;
    const random = randomStream(current.seed);
    const value = advance(structuredClone(current.value), action, random.next);
    if (value === undefined) return false;
    const next = { value: structuredClone(value), seed: random.snapshot() };
    target.actions.splice(target.step, Infinity, action);
    target.states.splice(target.step + 1, Infinity, next);
    target.step++;
    return true;
  }

  return {
    get state() {
      return structuredClone(history.states[history.step]!.value);
    },
    get canUndo() {
      return history.step > 0;
    },
    get canRedo() {
      return history.step < history.actions.length;
    },
    step(action: string) {
      return append(history, action);
    },
    undo() {
      if (history.step > 0) history.step--;
    },
    redo() {
      if (history.step < history.actions.length) history.step++;
    },
    reset() {
      history = start();
    },
    snapshot(): Snapshot {
      return { version: 1, key, seed, actions: history.actions.slice(), step: history.step };
    },
    // Rebuild before swapping so even invalid actions beyond the cursor leave the current run intact.
    restore(saved: unknown): boolean {
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return false;
      const s = saved as Snapshot;
      if (
        !["version", "key", "seed", "actions", "step"].every((k) => Object.hasOwn(s, k)) ||
        s.version !== 1 ||
        s.key !== key ||
        s.seed !== seed ||
        !Array.isArray(s.actions) ||
        s.actions.length > MAX_ACTIONS ||
        !Number.isInteger(s.step) ||
        s.step < 0 ||
        s.step > s.actions.length
      )
        return false;
      const next = start();
      for (const action of s.actions) if (!append(next, action)) return false;
      next.step = s.step;
      history = next;
      return true;
    },
  };
}
