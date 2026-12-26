import { randomInt } from "node:crypto";
import { deck } from "./equity.ts";
import { BOARD, categoryOf, legal, netOf, played, STACK, STREETS, type Deal, type State } from "./holdem.ts";
import { decide, shares } from "./opponent.ts";

/** What is kept of a table. The cards nobody has seen yet are in it, and never in the words for the tutor. */
export interface Session {
  deal: Deal;
  /** Chips won and lost over the hands finished, and how many there were. */
  won: number;
  hands: number;
  /** What was said of the learner's last decision. */
  said?: string;
  /** The decisions of this hand, and the last hands finished, for the tutor. */
  decisions: string[];
  past: string[];
}
const MOST_PAST = 4;
const LONGEST_PAST = 240;
const random = () => randomInt(2 ** 32) / 2 ** 32;
const percent = (share: number) => Math.round(share * 100) + "%";
const chips = (n: number) => `${n} ${n === 1 ? "chip" : "chips"}`;

/** What a call cost and what it was worth, in full and in short. Never which move was best: that hangs on all that would still be bet. */
export function coach(before: State, hand: string[], move: string): { said: string; short: string } {
  const { call } = legal(before)!;
  const { any, likely } = shares({ seat: 0, hand, state: before });
  // Nothing the opponent did says anything about its cards yet.
  const isOpen = !before.moves.some(({ seat }) => seat === 1);
  const about = `about ${percent(likely)} against ${isOpen ? "any two cards" : `the hands that fit its betting, ${percent(any)} against any two cards`}`;
  const short = `${STREETS[before.street]}: ${move}, share ${percent(likely)}`;
  if (!call) return { said: `Your share of the pot was ${about}.`, short: short + "." };
  const pot = before.pot + call;
  const need = call / pot;
  const exact = likely * pot - call;
  const gain = Math.round(exact);
  const does = gain === 0 ? `${likely > need ? "gains" : "loses"} less than a chip` : `${gain > 0 ? "gains" : "loses"} about ${chips(Math.abs(gain))}`;
  const worth = `${move === "c" ? "Calling" : "A call"} ${Math.abs(exact) < 0.1 * call ? "about breaks even" : does + " on average"}${before.street === 3 || call === before.stacks[0] ? "" : ", if nobody bets again"}.`;
  return { said: `Pot odds: ${call} to win ${before.pot}, so a call needs ${percent(need)}. Your share was ${about}. ${worth}`, short: `${short}, call ${call} needs ${percent(need)}.` };
}

function fresh(isButton: boolean): Deal {
  const cards = [...deck];
  for (let i = 0; i < 9; i++) {
    const j = randomInt(i, cards.length);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return { isButton, cards: cards.slice(0, 9), log: [] };
}
const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
function add(game: Session, move: string): State {
  game.deal = { ...game.deal, log: [...game.deal.log, move] };
  const state = played(game.deal);
  if (!state) throw Error("That move can't be made here.");
  return state;
}
/** The opponent plays until it is the learner's turn or the hand is over. */
function goOn(game: Session): Session {
  let state = played(game.deal)!;
  while (state.toAct === 1) state = add(game, decide({ seat: 1, hand: game.deal.cards.slice(2, 4), state }, random));
  if (state.end) {
    const net = netOf(state);
    game.won += net;
    game.hands++;
    game.past = [...game.past, `${game.deal.cards.slice(0, 2).join(" ")}${state.board.length ? " on " + state.board.join(" ") : ""}: ${signed(net)}. ${game.decisions.join(" ")}`.slice(0, LONGEST_PAST).trim()].slice(-MOST_PAST);
  }
  return game;
}
function begin(isButton: boolean, before?: Session): Session {
  const { won = 0, hands = 0, past = [] } = before ?? {};
  return goOn({ deal: fresh(isButton), won, hands, past, decisions: [] });
}

const isText = (value: unknown, longest: number) => typeof value === "string" && value.length <= longest;
const isTexts = (list: unknown, most: number, longest: number): list is string[] => Array.isArray(list) && list.length <= most && list.every((text) => isText(text, longest));
export function restore(kept: unknown): Session {
  const s = kept as Session;
  const { isButton, cards, log } = s?.deal ?? {};
  if (
    typeof isButton !== "boolean" ||
    !isTexts(cards, 9, 2) ||
    new Set(cards).size !== 9 ||
    cards.some((card) => !deck.includes(card)) ||
    !isTexts(log, 30, 4) ||
    !Number.isInteger(s.won) ||
    !Number.isInteger(s.hands) ||
    s.hands < 0 ||
    !isTexts(s.past, MOST_PAST, LONGEST_PAST) ||
    !isTexts(s.decisions, 30, 80) ||
    (s.said !== undefined && !isText(s.said, 400))
  )
    throw Error("This table can't be read any more.");
  const state = played({ isButton, cards, log });
  if (!state || state.toAct === 1) throw Error("This table can't be read any more.");
  return { deal: { isButton, cards, log }, won: s.won, hands: s.hands, past: s.past, decisions: s.decisions, ...(s.said ? { said: s.said } : {}) };
}

const [YOU, THEM] = ["You", "Opponent"] as const;
/** The hand as the learner sees it, in the writing of a recorded table, and how many steps that has. */
function tableOf({ isButton, cards, log }: Deal, state: State): { block: string; steps: number } {
  const names = [YOU, THEM];
  const streets: string[][] = [[`${names[isButton ? 0 : 1]}:p1`, `${names[isButton ? 1 : 0]}:p2`]];
  for (let street = 1; BOARD[street]! <= state.board.length && street < 4; street++) streets.push([]);
  for (const { seat, street, move } of state.moves) streets[street]!.push(`${names[seat]}:${move}`);
  const rows = ["kind: poker.table", "title: Poker practice", `seat ${YOU} ${STACK} ${cards.slice(0, 2).join("")}`, `seat ${THEM} ${STACK}`];
  let shown = "";
  if (state.end) {
    const { isShown, won } = state.end;
    const extra = isShown ? 0 : Math.abs(state.paid[0] - state.paid[1]);
    const wins = won.flatMap((n, seat) => (n ? [...(extra ? [`${names[seat]}:u${extra}`] : []), `${names[seat]}:w${n - extra}`] : []));
    if (isShown) {
      shown = `street show "${wins.join(" ")}" deal="${THEM}:${cards.slice(2, 4).join("")}"`;
      streets.push(wins);
    } else streets.at(-1)!.push(...wins);
  }
  streets.forEach((moves, at) => {
    if (at > 3 || (shown && at === streets.length - 1)) return;
    rows.push(`street ${STREETS[at]}${moves.length ? ` "${moves.join(" ")}"` : ""}${at ? ` cards=${state.board.slice(BOARD[at - 1], BOARD[at]).join("")}` : ""}`);
  });
  if (shown) rows.push(shown);
  return { block: rows.join("\n"), steps: 1 + streets.reduce((sum, moves) => sum + 1 + moves.length, 0) };
}

/** What the learner may know of the table: for the frame to draw, and in words for the tutor. */
export function seen(game: Session) {
  const { deal } = game;
  const state = played(deal)!;
  const hand = deal.cards.slice(0, 2);
  const made = state.board.length ? categoryOf(hand, state.board) : "";
  const { block, steps } = tableOf(deal, state);
  const { end, pot, board } = state;
  const can = legal(state);
  const net = end ? netOf(state) : 0;
  const theirs = end?.isShown ? categoryOf(deal.cards.slice(2, 4), board) : "";
  const result = !end
    ? ""
    : (theirs ? `${made} against ${theirs.toLowerCase()}. ` : state.moves.at(-1)!.seat ? "The opponent folds. " : "You fold. ") + (net > 0 ? `You win ${chips(net)}.` : net < 0 ? `You lose ${chips(-net)}.` : "The pot is split.");
  const betting = STREETS.flatMap((name, street) => {
    const moves = state.moves.filter((m) => m.street === street).map((m) => (m.seat ? "opponent " : "learner ") + m.move);
    return moves.length ? [`${name}: ${moves.join(", ")}`] : [];
  });
  const words = [
    `Playing two-player Texas Hold’em for practice chips, blinds 1 and 2, ${STACK} each at the start of a hand. The learner ${deal.isButton ? "has the button" : "is in the big blind"} with ${hand.join(" ")}${made ? ` (${made.toLowerCase()})` : ""}.`,
    board.length ? `Board ${board.join(" ")}.` : "",
    betting.length ? `Moves (k check, c call, f fold, b bet, r raise to): ${betting.join("; ")}.` : "",
    end ? result + (theirs ? ` The opponent showed ${deal.cards.slice(2, 4).join(" ")}.` : "") : `Pot ${pot}. The learner is to act${can!.call ? `: ${can!.call} to call, which needs ${percent(can!.call / (pot + can!.call))}` : ""}.`,
    game.said ? `Said of the last decision: ${game.said}` : "",
    `${signed(game.won)} chips over ${game.hands} ${game.hands === 1 ? "hand" : "hands"}.`,
    game.past.length ? `Last hands: ${game.past.join(" | ")}` : "",
  ];
  return { block, steps, isButton: deal.isButton, made, pot, top: Math.max(...state.paid), can, result, words: words.filter(Boolean).join(" ").slice(0, 2000) };
}

/** What the frame asks for: a first table, one that was kept, the next hand, or the learner's move and the opponent's answer to it. */
export function practice(data: unknown) {
  const { action, state } = data as { action?: unknown; state?: unknown };
  if (typeof action !== "string") return null;
  // What was already on the table; the frame plays the rest out step by step.
  const show = (game: Session, from: number) => ({ game, from, ...seen(game) });
  const DEALT = 3;
  if (action === "deal") return show(begin(true), DEALT);
  const game = restore(state);
  const { steps } = seen(game);
  if (action === "resume") return show(game, steps - 1);
  const now = played(game.deal)!;
  if (action === "next") return now.end ? show(begin(!game.deal.isButton, game), DEALT) : null;
  if (now.end) return null;
  add(game, action);
  const { said, short } = coach(now, game.deal.cards.slice(0, 2), action);
  game.said = said;
  game.decisions = [...game.decisions, short];
  return show(goOn(game), steps);
}
