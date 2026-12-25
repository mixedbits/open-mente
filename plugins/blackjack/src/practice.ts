import { randomInt } from "node:crypto";
import { table, visibleBlock } from "./table.ts";
import { actions, isNatural, net, type Frame } from "./rules.ts";
import { count, strategy } from "./strategy.ts";

export interface Session {
  block: string;
  shoe: string[];
  hints: boolean;
  prior: number;
}
function cardsOf(frame: Frame) {
  return [...frame.dealer, ...frame.hands.flatMap((h) => h.cards)];
}
function fresh(used: string[] = []) {
  const cards = Array.from("cdhs").flatMap((s) => Array.from("23456789TJQKA", (r) => r + s));
  const shoe = Array.from({ length: 6 }, () => cards).flat();
  for (const card of used) shoe.splice(shoe.indexOf(card), 1);
  for (let i = shoe.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shoe[i], shoe[j]] = [shoe[j]!, shoe[i]!];
  }
  return shoe;
}
function append(game: Session, move: string) {
  game.block += (game.block.includes("\nmoves:") ? " " : "\nmoves: ") + move;
  return table(game.block).frames.at(-1)!;
}
// Keep the dealer's hole card at the far end of the shoe until the reveal.
function finish(game: Session) {
  let frame = table(game.block).frames.at(-1)!;
  if (actions(frame).length) return game;
  frame = append(game, "/ " + game.shoe.shift());
  while (frame.hands.some((h) => net(frame, h) === null)) frame = append(game, game.shoe.pop()!);
  return game;
}
function deal(previous?: Session) {
  const shuffle = !previous || previous.shoe.length < 52;
  const shoe = shuffle ? fresh() : previous.shoe;
  const prior = shuffle ? 0 : previous.prior + count(table(previous.block).frames.at(-1)!);
  const first = shoe.pop()!,
    dealer = shoe.pop()!,
    second = shoe.pop()!;
  const game = {
    block: "kind: blackjack.table\ndealer: " + dealer + "\nplayer: " + first + second,
    shoe,
    prior,
    hints: previous?.hints ?? false,
  };
  // The dealer looks at the hole card first. With blackjack there, there is nothing to decide.
  if (isNatural([dealer, shoe[0]!]) && !isNatural([first, second])) append(game, "s");
  return finish(game);
}
export function restore(state: unknown): Session {
  const s = state as Session;
  if (
    typeof s?.block !== "string" ||
    !Array.isArray(s.shoe) ||
    s.shoe.length > 309 ||
    typeof s.hints !== "boolean" ||
    !Number.isInteger(s.prior) ||
    Math.abs(s.prior) > 120
  )
    throw Error("Invalid practice save.");
  const f = table(s.block).frames.at(-1)!;
  if (
    (f.dealer.length === 1 &&
      (!actions(f).length || s.shoe.length + cardsOf(f).length < 52 || isNatural([f.dealer[0]!, s.shoe[0]!]))) ||
    (f.dealer.length > 1 && f.hands.some((h) => net(f, h) === null))
  )
    throw Error("Incomplete save.");
  const seen = new Map<string, number>();
  for (const c of [...cardsOf(f), ...s.shoe]) {
    if (typeof c !== "string" || !/^[2-9TJQKA][cdhs]$/.test(c)) throw Error("Invalid shoe.");
    const n = (seen.get(c) ?? 0) + 1;
    if (n > 6) throw Error("Invalid shoe.");
    seen.set(c, n);
  }
  return { block: s.block, shoe: [...s.shoe], hints: s.hints, prior: s.prior };
}
export function practice(data: unknown) {
  const { action, state, block } = data as { action: string; state?: unknown; block?: string };
  let game: Session;
  if (action === "deal") game = deal();
  else if (action === "branch" && typeof block === "string") {
    const t = table(block),
      frame = t.frames.at(-1)!;
    if (!actions(frame).length) throw Error("Choose a decision.");
    const shoe = fresh(cardsOf(frame));
    // It is the player's turn, so the dealer has looked and has no blackjack.
    const hole = shoe.findIndex((card) => !isNatural([frame.dealer[0]!, card]));
    [shoe[0], shoe[hole]] = [shoe[hole]!, shoe[0]!];
    game = { block: visibleBlock(t, t.frames.length - 1), shoe, prior: 0, hints: false };
  } else {
    game = restore(state);
    const f = table(game.block).frames.at(-1)!;
    if (action === "next" && f.dealer.length >= 2) game = deal(game);
    else if (action === "hints") game.hints = !game.hints;
    else if (action !== "resume") {
      if (!actions(f).includes(action)) throw Error("Action unavailable.");
      const move =
        action === "split"
          ? "p" + game.shoe.pop() + game.shoe.pop()
          : action === "double"
            ? "d" + game.shoe.pop()
            : action === "hit"
              ? "h" + game.shoe.pop()
              : action === "stand"
                ? "s"
                : "r";
      append(game, move);
      finish(game);
    }
  }
  const frame = table(game.block).frames.at(-1)!;
  return { game, hint: game.hints ? strategy(frame).join(" or ") : "", running: game.prior + count(frame) };
}
