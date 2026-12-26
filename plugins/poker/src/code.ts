import { GAMES, type Game } from "./games.ts";

/**
 * A hand of the practice table in one word, for the tutor to copy and for the history to keep:
 * `holdem;200;4cQc;-;/Op1.Yp2.Oc.Yk;KhJcAh/Ob3.Yc;…`. The game, the chips each began with, the cards of the learner (Y)
 * and the opponent (O) as they were first seen, then each street: what was dealt, and after `/` the moves. `!` is the
 * showdown. It is the table's own rows, shortened: nothing in it is worked out again.
 */
const CARDS = /^(?:[2-9TJQKA][cdhs]|\?\?){1,10}$/;
const MOVES = /^[YO][apbrickfuwhl]\d{0,9}(?:\.[YO][apbrickfuwhl]\d{0,9})*$/;
const DEALT = /^[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14}(?:\.[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14})?$/;
const LONGEST = 600;

const short = (text = "") => text.replace(/\bYou:/g, "Y").replace(/\bOpponent:/g, "O").replaceAll(" ", ".");
const long = (text: string) => text.split(".").map((word) => (word[0] === "Y" ? "You:" : "Opponent:") + word.slice(1)).join(" ");

export function codeOf(block: string): string {
  const rows = block.split("\n");
  const seat = (id: string) => rows.map((row) => row.split(" ")).find(([word, name]) => word === "seat" && name === id)!;
  const [, , stack, yours] = seat("You");
  const streets = rows.flatMap((row) => {
    const [, name, moves, cards, deal] = /^street (\w+)(?: "([^"]*)")?(?: cards=(\S+))?(?: deal="([^"]*)")?$/.exec(row) ?? [];
    return name ? [`${name === "show" ? "!" : ""}${cards ?? short(deal)}/${short(moves)}`] : [];
  });
  return [/^game (\w+)$/m.exec(block)?.[1] ?? "holdem", stack, yours ?? "-", seat("Opponent")[3] ?? "-", ...streets].join(";");
}

/** The rows of a table, from its code. */
export function rowsOf(code: string): string[] {
  const [game = "", stack = "", yours = "", theirs = "", ...streets] = code.length > LONGEST ? [] : code.trim().split(";");
  const isGame = Object.hasOwn(GAMES, game);
  const names = isGame ? GAMES[game as Game].streets : [];
  const rows = streets.map((street, i) => {
    const isShow = street[0] === "!" && i === streets.length - 1;
    const [dealt = "", moves = "", ...more] = street.slice(isShow ? 1 : 0).split("/");
    const name = isShow ? "show" : names[i];
    if (!name || more.length || (moves && !MOVES.test(moves)) || (dealt && !CARDS.test(dealt) && !DEALT.test(dealt))) return undefined;
    return `street ${name}${moves ? ` "${long(moves)}"` : ""}${dealt ? (CARDS.test(dealt) ? ` cards=${dealt}` : ` deal="${long(dealt)}"`) : ""}`;
  });
  if (!isGame || !/^\d{1,9}$/.test(stack) || !streets.length || rows.includes(undefined) || [yours, theirs].some((cards) => cards !== "-" && !CARDS.test(cards))) throw Error("That hand's code can't be read. Copy it whole, with nothing changed.");
  const seat = (id: string, cards: string) => `seat ${id} ${stack}${cards === "-" ? "" : ` ${cards}`}`;
  return ["burn true", ...(game === "holdem" ? [] : [`game ${game}`]), seat("You", yours), seat("Opponent", theirs), ...(rows as string[])];
}
