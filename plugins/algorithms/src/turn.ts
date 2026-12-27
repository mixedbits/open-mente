import type { Decision, Run } from "./runs.ts";

/** How far the learner is in making a run's moves themselves. */
export interface Turn {
  /** The decision they are at; as many as there are when it is over. */
  at: number;
  /** What they tried there that was wrong. */
  tried: string[];
  /** How many they had right at their first try, with nothing shown. */
  first: number;
}
export const newTurn = (): Turn => ({ at: 0, tried: [], first: 0 });

/** A turn as it was kept, if it can be one of this run. */
export function turnIn(kept: unknown, { decisions }: Run): Turn {
  const { at, tried, first } = (kept ?? {}) as Partial<Record<keyof Turn, unknown>>;
  const isCount = (n: unknown, most: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= most;
  if (!isCount(at, decisions.length) || !isCount(first, at) || !Array.isArray(tried)) return newTurn();
  return { at, first, tried: tried.filter((each): each is string => typeof each === "string").slice(0, 20) };
}

export const isRight = ({ right, fine = [] }: Decision, move: string) => move === right || fine.includes(move);

/** The learner's move: what comes of it, and what they are told. */
export function moved({ decisions }: Run, turn: Turn, move: string): { turn: Turn; said: string } {
  const decision = decisions[turn.at]!;
  if (!isRight(decision, move)) return { turn: { ...turn, tried: [...new Set([...turn.tried, move])] }, said: `Not that one. ${decision.rule}` };
  const said = move === decision.right ? "Right." : `Right. ${decision.note}`;
  return { turn: { at: turn.at + 1, tried: [], first: turn.first + (turn.tried.length ? 0 : 1) }, said };
}

/** A cell or a list as the learner would name it. */
export const nameOf = ({ steps }: Run, move: string): string => {
  const [, list, place] = /^(?:l(\d+)|r\d+:(\d+))$/.exec(move) ?? [];
  const { lists, rows } = steps[0]!;
  return list ? `${lists!.name === "buckets" ? "bucket" : "slot"} ${list}` : place ? `${rows[0]!.name === "table" ? "slot" : "place"} ${place}` : `"${move}"`;
};
/** The answer, for who asks to be shown it: it doesn't count as theirs. */
export function given(run: Run, turn: Turn): { turn: Turn; said: string } {
  const { right, rule } = run.decisions[turn.at]!;
  return { turn: { ...turn, at: turn.at + 1, tried: [] }, said: `The answer: ${nameOf(run, right)}. ${rule}` };
}
