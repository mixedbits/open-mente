import { Unreadable } from "./block.ts";
import { FLAWS, type Flaw } from "./flaws.ts";
import { COSTS, PATTERNS, PROBLEMS, type Cost, type Pattern, type Problem } from "./problems.ts";

/** Interview practice: rounds of cards, problems to name and code to break mixed, so that what comes next gives nothing away. */
/** It has no rows of its own. */
export function readInterview(block: string): void {
  const row = block.split(/\r?\n/).find((line) => line.trim() && !/^\s*(kind|title)\s*:/i.test(line));
  if (row) throw new Unreadable(`This figure has no rows but kind and title: "${row.trim().slice(0, 40)}".`);
}
export const isInterview = (block: string) => /^\s*kind\s*:\s*algorithms\.interview\s*$/im.test(block);
const problem = new Map(PROBLEMS.map((each) => [each.id, each]));
const flaw = new Map(FLAWS.map((each) => [each.id, each]));
export type Card = { problem: Problem } | { flaw: Flaw };
export const cardOf = (id: string): Card => (problem.has(id) ? { problem: problem.get(id)! } : { flaw: flaw.get(id)! });

/** In a round, which kind of card stands where. */
const ROUND = ["problem", "problem", "flaw", "problem", "flaw", "problem"] as const;
export interface Practice {
  round: string[];
  at: number;
  /** Of a problem: how many of its two questions are answered. Of code: 1 when it is broken. */
  done: number;
  /** What was said to the question at hand, and was wrong. */
  tried: string[];
  /** Whether this card took help, or more than one try. */
  isHelped: boolean;
  /** The input typed last for this card. */
  input: string[];
  /** Every card met, the latest last: whether it was done without help or a wrong answer. */
  met: [string, boolean][];
}

/** Cards not met before; then those that went wrong; then the others, the longest ago first. */
export function newRound(met: Practice["met"], chance: () => number = Math.random): Practice {
  const of = (ids: string[]) => {
    const rank = (id: string) => { const at = met.findIndex(([each]) => each === id); return at < 0 ? -1000 + chance() : at + (met[at]![1] ? 1000 : 0); };
    return ids.map((id) => ({ id, rank: rank(id) })).sort((one, other) => one.rank - other.rank).map(({ id }) => id);
  };
  const cards = { problem: of([...problem.keys()]), flaw: of([...flaw.keys()]) };
  return { round: ROUND.map((kind) => cards[kind].shift()!), at: 0, done: 0, tried: [], isHelped: false, input: [], met };
}

/** What was kept, when it is whole; or else a new round. */
export function practiceIn(kept: unknown, chance?: () => number): Practice {
  const { round, at, done, tried, isHelped, input, met } = (kept ?? {}) as Partial<Record<keyof Practice, unknown>>;
  const known = (id: unknown) => typeof id === "string" && (problem.has(id) || flaw.has(id));
  const isMet = Array.isArray(met) && met.every((each) => Array.isArray(each) && known(each[0]) && typeof each[1] === "boolean");
  const texts = (all: unknown): all is string[] => Array.isArray(all) && all.length < 10 && all.every((each) => typeof each === "string");
  const isWhole = isMet && Array.isArray(round) && round.length === ROUND.length && round.every(known) && Number.isInteger(at) && (at as number) >= 0 && (at as number) <= round.length && Number.isInteger(done) && (done as number) >= 0 && (done as number) <= (at === round.length || !("problem" in cardOf(round[at as number])) ? 1 : 2) && texts(tried) && texts(input) && typeof isHelped === "boolean";
  return isWhole ? { round, at, done, tried, isHelped, input, met } as Practice : newRound(isMet ? (met as Practice["met"]) : [], chance);
}

export const isDone = (practice: Practice) => practice.done === ("problem" in cardOf(practice.round[practice.at]!) ? 2 : 1);
/** What can be said to a problem's question, in an order that says nothing: the same for every problem. */
export const optionsOf = ({ patterns, costs }: Problem, question: number): (Pattern | Cost)[] => (question === 0 ? PATTERNS.filter((each) => patterns.includes(each)) : COSTS.filter((each) => costs.includes(each)));
export const rightOf = ({ patterns, costs }: Problem, question: number): string => (question === 0 ? patterns[0] : costs[0]);

/** One step on in a card: right goes to its next question, wrong is remembered. */
export function answered(practice: Practice, isRight: boolean, given: string): Practice {
  if (!isRight) return { ...practice, isHelped: true, tried: [...practice.tried, given] };
  const next = { ...practice, done: practice.done + 1, tried: [] };
  if (!isDone(next)) return next;
  const id = next.round[next.at]!;
  return { ...next, met: [...next.met.filter(([each]) => each !== id), [id, !next.isHelped]] };
}
export const onward = (practice: Practice): Practice => ({ ...practice, at: practice.at + 1, done: 0, tried: [], isHelped: false, input: [] });

export const nameOfCard = (id: string) => { const card = cardOf(id); return "problem" in card ? card.problem.patterns[0] : `Broken code: ${card.flaw.say}`; };
export function results({ round, met }: Practice): { id: string; isRight: boolean }[] {
  const said = new Map(met);
  return round.map((id) => ({ id, isRight: said.get(id) === true }));
}
/** What the tutor is told. */
export function interviewWords(practice: Practice): string {
  if (practice.at >= practice.round.length) {
    const all = results(practice);
    const missed = all.filter(({ isRight }) => !isRight).map(({ id }) => nameOfCard(id));
    return `Interview practice. The learner has finished a round: ${all.length - missed.length} of ${all.length} without help.${missed.length ? ` With help, or after a wrong answer: ${missed.join("; ")}.` : ""}`;
  }
  const card = cardOf(practice.round[practice.at]!);
  const place = `Interview practice, card ${practice.at + 1} of ${practice.round.length}.`;
  const tried = practice.tried.length ? ` They said ${practice.tried.join(", ")}: wrong.` : "";
  const quiet = " Don't tell them the answer unless they ask for it: help them find it.";
  if ("flaw" in card) return `${place} The learner looks for an input that ${card.flaw.slow ? `makes this take ${card.flaw.slow.from} or more ${card.flaw.slow.what}` : "breaks this code"}. ${card.flaw.say}\n${card.flaw.code}\n${practice.input.length ? `Their last input: ${card.flaw.fields.map(({ name }, i) => `${name} = ${practice.input[i] ?? ""}`).join(", ")}. ` : ""}${isDone(practice) ? `They have the answer: ${card.flaw.why}` : quiet.trim()}`;
  const { say, sizes, patterns, costs } = card.problem;
  return `${place} The problem: ${say} ${practice.done === 0 ? `They are asked for its pattern.${tried}${quiet}` : practice.done === 1 ? `They have the pattern, ${patterns[0]}, and are asked what it costs for ${sizes}.${tried}${quiet}` : `They have the pattern, ${patterns[0]}, and its cost, ${costs[0]}.`}`;
}
