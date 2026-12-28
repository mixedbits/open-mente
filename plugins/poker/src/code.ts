import { GAMES, type Game } from "./games.ts";

/**
 * A hand of the practice table in one word, for the tutor to copy and for the history to keep:
 * `holdem;200;4cQc;-;/Op1.Yp2.Oc.Yk;KhJcAh/Ob3.Yc;…`. The game, the chips each began with, the cards of the learner (Y)
 * and the opponent (O) as they were first seen, then each street: what was dealt, and after `/` the moves. `!` is the
 * showdown. Three-handed Hold'em adds a third player and uses `holdem3` at the front, with A for Opp1 and B for Opp2.
 * It is the table's own rows, shortened: nothing in it is worked out again.
 */
const CARDS = /^(?:[2-9TJQKA][cdhs]|\?\?){1,10}$/;
const MOVES = /^[YO][apbrickfuwhl]\d{0,9}(?:\.[YO][apbrickfuwhl]\d{0,9})*$/;
const DEALT = /^[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14}(?:\.[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14})?$/;
const MOVES3 = /^[YAB][apbrickfuwhl]\d{0,9}(?:\.[YAB][apbrickfuwhl]\d{0,9})*$/;
const DEALT3 = /^[YAB](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14}(?:\.[YAB](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14})*$/;
const LONGEST = 600;

const short2 = (text = "") => text.replace(/\bYou:/g, "Y").replace(/\bOpponent:/g, "O").replaceAll(" ", ".");
const long2 = (text: string) => text.split(".").map((word) => (word[0] === "Y" ? "You:" : "Opponent:") + word.slice(1)).join(" ");
const short3 = (text = "") =>
  text
    .replace(/\bYou:/g, "Y")
    .replace(/\bOpp1:/g, "A")
    .replace(/\bOpp2:/g, "B")
    .replaceAll(" ", ".");
const long3 = (text: string) =>
  text
    .split(".")
    .map((word) => {
      const [, seat = "", rest = ""] = /^([YAB])(.*)$/.exec(word) ?? [];
      const name = seat === "Y" ? "You:" : seat === "A" ? "Opp1:" : seat === "B" ? "Opp2:" : "";
      return name ? name + rest : word;
    })
    .join(" ");

export function codeOf(block: string): string {
  const rows = block.split("\n");
  const seats = rows.map((row) => row.split(" ")).filter(([word]) => word === "seat");
  const seat = (id: string) => seats.find(([, name]) => name === id)!;
  const [, , stack, yours] = seat("You");
  const three = seats.length === 3 && seats.some(([, name]) => name === "Opp1" || name === "Opp2");
  const short = three ? short3 : short2;
  const streets = rows.flatMap((row) => {
    const [, name, moves, cards, deal] = /^street (\w+)(?: "([^"]*)")?(?: cards=(\S+))?(?: deal="([^"]*)")?$/.exec(row) ?? [];
    return name ? [`${name === "show" ? "!" : ""}${cards ?? short(deal)}/${short(moves)}`] : [];
  });
  if (three) {
    const first = seats[0]?.[1];
    const button = first === "Opp1" ? 1 : first === "Opp2" ? 2 : 0;
    return ["holdem3", stack, String(button), yours ?? "-", seat("Opp1")?.[3] ?? "-", seat("Opp2")?.[3] ?? "-", ...streets].join(";");
  }
  return [/^game (\w+)$/m.exec(block)?.[1] ?? "holdem", stack, yours ?? "-", seat("Opponent")?.[3] ?? "-", ...streets].join(";");
}

/** The rows of a table, from its code. */
export function rowsOf(code: string): string[] {
  const long = code.startsWith("holdem3;") ? long3 : long2;
  const parts = code.length > LONGEST ? [] : code.trim().split(";");
  const three = parts[0] === "holdem3";
  if (three) {
    const [, stack = "", button = "", yours = "", opp1 = "", opp2 = "", ...streets] = parts;
    const names = ["pre", "flop", "turn", "river"];
    const rows = streets.map((street, i) => {
      const isShow = street[0] === "!" && i === streets.length - 1;
      const [dealt = "", moves = "", ...more] = street.slice(isShow ? 1 : 0).split("/");
      const name = isShow ? "show" : names[i];
      if (!name || more.length || (moves && !MOVES3.test(moves)) || (dealt && !CARDS.test(dealt) && !DEALT3.test(dealt))) return undefined;
      return `street ${name}${moves ? ` "${long(moves)}"` : ""}${dealt ? (CARDS.test(dealt) ? ` cards=${dealt}` : ` deal="${long(dealt)}"`) : ""}`;
    });
    if (
      !streets.length ||
      rows.includes(undefined) ||
      !/^[012]$/.test(button) ||
      !/^\d{1,9}$/.test(stack) ||
      [yours, opp1, opp2].some((cards) => cards !== "-" && !CARDS.test(cards))
    )
      throw Error("That hand's code can't be read. Copy it whole, with nothing changed.");
    const order = [Number(button), (Number(button) + 1) % 3, (Number(button) + 2) % 3];
    const ids = ["You", "Opp1", "Opp2"];
    const cards = [yours, opp1, opp2];
    const seats = order.map((logical) => `seat ${ids[logical]} ${stack}${cards[logical] === "-" ? "" : ` ${cards[logical]}`}`);
    return [...seats, ...(rows as string[])];
  }
  const [game = "", stack = "", yours = "", theirs = "", ...streets] = parts;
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
  return [...(game === "holdem" ? [] : [`game ${game}`]), seat("You", yours), seat("Opponent", theirs), ...(rows as string[])];
}
