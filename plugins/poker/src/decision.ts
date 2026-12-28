import { deck } from "./equity.ts";
import { multiway } from "./multiway.ts";
import { categoryOf, legal, played, type Start } from "./rules.ts";
import { spotAt, type Spot } from "./spot.ts";
import { handView, readTable } from "./table.ts";

// Check the prefix against the same betting rules as practice. The cards are
// placeholders only: a showdown ends the replay and never returns a decision.
export function verified(spot: Spot) {
  if (spot.game !== "holdem") return;
  const { start, names, streets, isButton, seats } = spot;
  const button = isButton ? 0 : 1;
  const blind = streets[0]?.words ?? [];
  const small = Number(blind[0]?.split(":p")[1]);
  if (
    !small ||
    small >= start.big ||
    blind[0] !== names[button] + ":p" + small ||
    blind[1] !== names[1 - button] + ":p" + start.big ||
    streets.reduce((n, s) => n + s.words.length, 0) !== start.moves.length + 2
  )
    return;
  const paid: [number, number] = isButton ? [small, start.big] : [start.big, small];
  const stack = (i: 0 | 1) => seats.find((s) => s.id === names[i])!.stack - paid[i];
  const initial: Start = {
    ...start,
    paid,
    stacks: [stack(0), stack(1)],
    pot: small + start.big,
    street: 0,
    board: [],
    toAct: button,
    least: start.big,
    acted: 0,
    raises: 0,
    moves: [],
  };
  const state = played({
    game: "holdem",
    isButton,
    cards: deck.slice(0, 9),
    log: start.moves.map((m) => m.move),
    start: initial,
  });
  if (
    !state ||
    state.toAct !== start.toAct ||
    state.street !== start.street ||
    state.pot !== start.pot ||
    state.moves.some((m, i) => m.street !== start.moves[i]!.street || m.seat !== start.moves[i]!.seat) ||
    state.paid.some((amount, i) => amount !== start.paid[i])
  )
    return;
  return { small, state };
}

export function decision(block: string, step: number) {
  const table = readTable(block);
  if (table.drill) return null;
  const { hand } = table;
  const index = step === -1 ? hand.frames.length - 1 : step;
  const view = handView(hand, index);
  const seats = view.seats.map((seat) => {
    const known = seat.cards.length && ![...seat.cards, ...view.board].includes("??");
    const ready = !view.game.startsWith("omaha") || view.board.length >= 3;
    const made = known && ready ? categoryOf(view.game, seat.cards, view.board) : "";
    return made ? { ...seat, made } : seat;
  });
  const result = { ...view, seats };
  if (seats.length > 2) {
    const facts = multiway(hand, index);
    return facts ? { ...result, multiway: facts } : result;
  }
  const spot = seats.length === 2 && spotAt(hand, view.step, true);
  if (!spot) return result;
  const { start, names } = spot;
  const replay = verified(spot);
  if (!replay) return result;
  const can = legal(replay.state)!;
  const actions = {
    actor: names[start.toAct],
    effectivePot: start.pot,
    ...(can.call ? { fold: true, call: can.call, breakEven: can.call / (start.pot + can.call) } : { check: true }),
    ...(can.raise ? { [Math.max(...start.paid) ? "raiseTo" : "bet"]: can.raise } : {}),
  };
  return { ...result, actions };
}

// Only explicit lines following this table count. Never carry a claim across another fence.
export function claims(text: string) {
  const notes: string[] = [];
  const sections = text.split(/^[ \t]*```/m);
  for (let i = 1; i < sections.length && i <= 15; i += 2) {
    const block = sections[i]!.replace(/^interactive[ \t]*\r?\n/, "");
    if (block === sections[i] || !/^\s*kind\s*:\s*poker\.table\s*$/im.test(block)) continue;
    const lines = (sections[i + 1] ?? "").matchAll(/^(Pot|(?:To match|Hand) ([a-z]\w{0,7})):[ \t]*([^\r\n]+)/gim);
    let view: ReturnType<typeof decision> = null;
    for (const [, label, id, value] of lines) {
      view ??= decision(block, -1);
      if (!view) break;
      const seat = view.seats.find((s) => s.id === id);
      const expected = !id ? view.pot : /^to/i.test(label!) ? seat?.toMatch : seat && "made" in seat ? seat.made : undefined;
      if (expected === undefined || String(expected).toLowerCase() !== value!.trim().toLowerCase())
        notes.push(`Poker table, final step. ${label}: ${expected ?? "unknown from visible cards and seats"}.`);
      if (notes.length === 5) return notes;
    }
  }
  return notes;
}
