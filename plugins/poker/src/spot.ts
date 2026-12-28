import { GAMES, hasBoard, isStud, lastStreet, type Game } from "./games.ts";
import type { Move, Seat, Start } from "./rules.ts";
import { readTable, type Hand } from "./table.ts";

/** A step of a recorded hand that can be played on from. */
export interface Spot {
  game: Game;
  start: Start;
  /** The learner's seat, then the opponent's, as the table names them. */
  names: [string, string];
  hand: string[];
  /** Whether the learner acts last on the streets after the flop. */
  isButton: boolean;
  /** Cards the table shows, which can't be dealt again. */
  shown: string[];
  /** In Stud, the opponent's visible cards by slot: their upcards and any card shown. */
  opponent?: (string | undefined)[];
  title: string;
  seats: { id: string; stack: number }[];
  /** The moves recorded on each street up to that step. */
  streets: { words: string[] }[];
  /** A shared starting ante in a long hand, written as an `ante` row. */
  ante?: number;
}
const NAMES = ["pre", "flop", "turn", "river"];
const isAnte = (word: string) => /^[^:]+:a\d*$/i.test(word);
/** A drawn table has room for 40 steps: from here on each street takes four at most, and the end five. */
export const isLong = (steps: number, streetsLeft: number) => steps + 4 * streetsLeft > 32;

function streetsOf(block: string): { name: string; words: string[] }[] {
  return block.split(/\r?\n/).flatMap((row) => {
    const [, name, rest] = /^\s*street\s+(\w+)(.*)$/i.exec(row) ?? [];
    if (!name) return [];
    const words = rest!.replace(/\bdeal=(?:"[^"]*"|\S+)/i, "").match(/[a-z][a-z0-9]{0,7}:[apbrickfuwhl]\d*(?=["\s]|$)/gi) ?? [];
    return [{ name: name.toLowerCase(), words }];
  });
}

/** Two players left in a hand with a board or in Stud, one of them to act, and the learner's cards known: otherwise undefined. */
export function spotAt(hand: Hand, index: number, prefixOnly = false): Spot | undefined {
  const frame = hand.frames[index];
  const game = hand.game;
  // Chips that were in the pot from the start have no moves behind them to go by.
  if (!frame || !(hasBoard(game) || isStud(game) || game === "27") || hand.frames[0]!.pot) return undefined;
  const left = frame.seats.filter((seat) => !seat.folded);
  const all = streetsOf(hand.block);
  const steps = [undefined, ...all.flatMap(({ name, words }, street) => [undefined, ...words].map((word) => ({ name, street, word })))];
  if (left.length !== 2 || steps.length !== hand.frames.length || !steps[index]) return undefined;
  const { street, name } = steps[index];
  if (name === "show" || isLong(index + 1, lastStreet(game) - street)) return undefined;
  const stud = isStud(game);
  const draw = game === "27";

  // The first seat has the button, but at the practice table, where the learner always sits first. A hand recorded in another order isn't gone on with in the wrong one.
  const around = <T>(seats: readonly T[]) => (hand.isTheirButton ? seats.toReversed() : seats);
  if (!stud) {
    const isInOrder = steps.every((step, i) => {
      if (prefixOnly && i >= index) return true;
      if (!step || step.word || step.name === "show") return true;
      const opener = all[step.street]?.words.find((word) => !isAnte(word))?.split(":")[0];
      if (!opener) return true;
      const seats = around(hand.frames[i]!.seats);
      const expected = step.street || seats.length > 2 ? [...seats.slice(1), seats[0]!].find((seat) => !seat.folded && seat.stack) : seats[0];
      return expected?.id === opener;
    });
    if (!isInOrder) return undefined;
  }

  const [first, second] = [...around(frame.seats).slice(1), around(frame.seats)[0]!].filter((seat) => !seat.folded) as [typeof frame.seats[number], typeof frame.seats[number]];
  const moves: (Omit<Move, "seat"> & { id: string })[] = [];
  let big = 1;
  let least = 1;
  let raises = 0;
  for (let i = 1; i <= index; i++) {
    const { word, street: at } = steps[i]!;
    if (!word) {
      raises = 0;
      continue;
    }
    const [id, verb] = [word.slice(0, word.indexOf(":")), word[word.indexOf(":") + 1]!.toLowerCase()];
    if ("uwhl".includes(verb)) return undefined;
    if (verb === "a") continue;
    const before = hand.frames[i - 1]!;
    const own = before.seats.find((seat) => seat.id === id)!.paid;
    const top = Math.max(...before.seats.map((seat) => seat.paid));
    const to = hand.frames[i]!.seats.find((seat) => seat.id === id)!.paid;
    if (verb === "p") {
      big = Math.max(big, to);
      continue;
    }
    const isRaise = to > top;
    moves.push({ id, street: at, move: isRaise ? (top ? "r" : "b") + to : verb === "i" ? "c" : verb, size: isRaise ? (to - top) / (before.pot + top - own) : (top - own) / before.pot, raises });
    if (isRaise) {
      raises++;
      if (at === street) least = Math.max(least, to - top);
    }
  }
  const actedBase = stud && street === 0 ? 1 : 0;
  const acted = actedBase + moves.filter((move) => move.street === street && (move.id === first.id || move.id === second.id)).length;
  if (prefixOnly && !street && (index < 3 || !first.paid || !second.paid)) return undefined;
  const next = prefixOnly ? undefined : steps[index + 1];
  let toAct: string | undefined;
  if (stud) {
    toAct = next?.word ? /^(\w+):[kbrcfi]/i.exec(next.word)?.[1] : undefined;
    if (!toAct && first.paid !== second.paid) toAct = (first.paid < second.paid ? first : second).id;
    else if (!toAct && acted === 1 && moves.length) toAct = moves.at(-1)!.id === first.id ? second.id : first.id;
  } else if (next) toAct = /^(\w+):[kbrcfi]/i.exec(next.word ?? "")?.[1];
  else if (first.paid !== second.paid) toAct = (first.paid < second.paid ? first : second).id;
  else if (!acted) toAct = street ? first.id : undefined;
  else if (acted === 1) toAct = moves.at(-1)!.id === first.id ? second.id : first.id;
  const acting = left.find((seat) => seat.id === toAct);
  if (!acting?.stack) return undefined;
  const resting = left.find((seat) => seat !== acting)!;
  if (!resting.stack && resting.paid <= acting.paid) return undefined;
  const { dealt } = GAMES[game];
  const knows = (seat: typeof acting) => (stud ? seat.cards.length >= 3 : seat.cards.length === dealt) && !seat.cards.includes("??");
  const learner = prefixOnly ? acting : [acting, resting].find(knows);
  if (!learner || frame.board.includes("??")) return undefined;
  const opponent = learner === acting ? resting : acting;

  const seats = [learner, opponent] as const;
  const stacks: [number, number] = [learner.stack, opponent.stack];
  const paid: [number, number] = [learner.paid, opponent.paid];
  // What the other can't match comes back at once.
  const over = ([0, 1] as Seat[]).find((seat) => paid[seat] > paid[seat ? 0 : 1] + stacks[seat ? 0 : 1]);
  const back = over === undefined ? 0 : paid[over] - paid[over ? 0 : 1] - stacks[over ? 0 : 1];
  if (over !== undefined) {
    paid[over] -= back;
    stacks[over] += back;
  }
  let room = index;
  const streets = all.slice(0, street + 1).map((s) => {
    room--;
    const words = s.words.slice(0, room);
    room -= words.length;
    return { words };
  });
  if (back) streets.at(-1)!.words.push(`${seats[over!].id}:u${back}`);
  const shown = [
    ...frame.board,
    ...(stud || draw
      ? hand.frames.slice(0, index + 1).flatMap((f) => f.seats.flatMap((seat) => seat.cards))
      : frame.seats.filter((seat) => seat !== opponent).flatMap((seat) => seat.cards)
    ).filter((card) => card !== "??"),
  ];
  // A draw game needs enough unseen cards for the hidden hand and every remaining draw. (Counted, not looked up in the
  // deck: that comes with the ranking tables, which the figure's page can't load.)
  if (draw && 52 - new Set(shown).size < 5 + 10 * (lastStreet(game) - street)) return undefined;
  const ante = Number(/^\s*ante\s+(\d+)\s*$/mi.exec(hand.block)?.[1]);
  return {
    game,
    ...(ante ? { ante } : {}),
    start: {
      street,
      board: [...frame.board],
      stacks,
      paid,
      pot: frame.pot - back,
      toAct: acting === learner ? 0 : 1,
      least: Math.max(least, big),
      big,
      acted,
      raises,
      moves: moves.flatMap(({ id, ...move }): Move[] => (id === learner.id ? [{ seat: 0, ...move }] : id === opponent.id ? [{ seat: 1, ...move }] : [])),
      stack: hand.frames[0]!.seats.find((seat) => seat.id === learner.id)!.stack,
    },
    names: [learner.id, opponent.id],
    hand: [...learner.cards],
    isButton: learner.id === second.id,
    shown,
    ...(stud ? { opponent: opponent.cards.map((card) => (card === "??" ? undefined : card)) } : {}),
    title: hand.title ?? "",
    seats: hand.frames[0]!.seats.map(({ id, stack }) => ({ id, stack })),
    streets,
  };
}
export function readSpot(block: string, index: number): Spot {
  const table = readTable(block);
  const spot = table.drill ? undefined : spotAt(table.hand, index);
  if (!spot) throw Error("This step can't be played on from.");
  return spot;
}
