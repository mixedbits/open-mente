import { GAMES, type Game } from "./games.ts";

/**
 * A hand of the practice table in one word, for the tutor to copy and for the history to keep:
 * `holdem;200;4cQc;-;/Op1.Yp2.Oc.Yk;KhJcAh/Ob3.Yc;…`. The game, the chips each began with, the cards of the learner (Y)
 * and the opponent (O) as they were first seen, then each street: what was dealt, and after `/` the moves. `!` is the
 * showdown. Multiway Hold'em adds players and uses `holdem3` to `holdem6` at the front, with A for Opp1, B for Opp2,
 * C for Opp3, D for Opp4 and E for Opp5. It is the table's own rows, shortened: nothing in it is worked out again.
 */
const CARDS = /^(?:[2-9TJQKA][cdhs]|\?\?){1,10}$/;
const MOVES = /^[YO][apbrickfuwhl]\d{0,9}(?:\.[YO][apbrickfuwhl]\d{0,9})*$/;
const DEALT = /^[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14}(?:\.[YO](?:\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14})?$/;
const LONGEST = 600;
const HAS = "apbrickfuwhl";
const LABELS = ["Y", "A", "B", "C", "D", "E"] as const;
const IDS = ["You", "Opp1", "Opp2", "Opp3", "Opp4", "Opp5"] as const;
const COUNT = [3, 4, 5, 6] as const;
type Count = (typeof COUNT)[number];
const isCount = (value: number): value is Count => (COUNT as readonly number[]).includes(value);
const labelsOf = (players: number) => LABELS.slice(0, players).join("");
const movePattern = (players: Count) =>
  new RegExp(`^[${labelsOf(players)}][${HAS}]\\d{0,9}(?:\\.[${labelsOf(players)}][${HAS}]\\d{0,9})*$`);
const dealPattern = (players: Count) =>
  new RegExp(`^[${labelsOf(players)}](?:\\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14}(?:\\.[${labelsOf(players)}](?:\\d{1,5}:)?[2-9TJQKAcdhs?0]{1,14})*$`);
const MOVES_MULTI = Object.fromEntries(COUNT.map((players) => [players, movePattern(players)])) as Record<Count, RegExp>;
const DEALT_MULTI = Object.fromEntries(COUNT.map((players) => [players, dealPattern(players)])) as Record<Count, RegExp>;

const short2 = (text = "") => text.replace(/\bYou:/g, "Y").replace(/\bOpponent:/g, "O").replaceAll(" ", ".");
const long2 = (text: string) => text.split(".").map((word) => (word[0] === "Y" ? "You:" : "Opponent:") + word.slice(1)).join(" ");
const shortMulti = (text = "", players: Count) => {
  let short = text.replace(/\bYou:/g, "Y");
  for (let i = 1; i < players; i++) short = short.replace(new RegExp(`\\bOpp${i}:`, "g"), LABELS[i]!);
  return short.replaceAll(" ", ".");
};
const longMulti = (text: string, players: Count) =>
  text
    .split(".")
    .map((word) => {
      const label = word[0];
      if (label === "Y") return "You:" + word.slice(1);
      const at = LABELS.indexOf(label as (typeof LABELS)[number]);
      return at >= 1 && at < players ? `${IDS[at]}:${word.slice(1)}` : word;
    })
    .join(" ");

export function codeOf(block: string): string {
  const rows = block.split("\n");
  const seats = rows.map((row) => row.split(" ")).filter(([word]) => word === "seat");
  const seat = (id: string) => seats.find(([, name]) => name === id)!;
  const names = new Set(seats.map(([, name]) => name));
  const players = seats.length;
  const multi = isCount(players) &&
    names.size === players &&
    ["You", ...Array.from({ length: players - 1 }, (_, i) => `Opp${i + 1}`)].every((name) => names.has(name));
  if (multi) {
    const count = players as Count;
    const short = (text = "") => shortMulti(text, count);
    const first = seats[0]?.[1];
    const button = first === "You" ? 0 : /^Opp([1-5])$/.exec(first ?? "")?.[1] ? Number(/^Opp([1-5])$/.exec(first!)![1]) : 0;
    const streets = rows.flatMap((row) => {
      const [, name, moves, cards, deal] = /^street (\w+)(?: "([^"]*)")?(?: cards=(\S+))?(?: deal="([^"]*)")?$/.exec(row) ?? [];
      return name ? [`${name === "show" ? "!" : ""}${cards ?? short(deal)}/${short(moves)}`] : [];
    });
    const cards = Array.from({ length: count }, (_, logical) => seat(IDS[logical]!)?.[3] ?? "-");
    return [`holdem${count}`, seat("You")?.[2] ?? "", String(button), ...cards, ...streets].join(";");
  }
  const [, , stack, yours] = seat("You");
  const short = short2;
  const streets = rows.flatMap((row) => {
    const [, name, moves, cards, deal] = /^street (\w+)(?: "([^"]*)")?(?: cards=(\S+))?(?: deal="([^"]*)")?$/.exec(row) ?? [];
    return name ? [`${name === "show" ? "!" : ""}${cards ?? short(deal)}/${short(moves)}`] : [];
  });
  return [/^game (\w+)$/m.exec(block)?.[1] ?? "holdem", stack, yours ?? "-", seat("Opponent")?.[3] ?? "-", ...streets].join(";");
}

/** The rows of a table, from its code. */
export function rowsOf(code: string): string[] {
  const parts = code.length > LONGEST ? [] : code.trim().split(";");
  const multiMatch = /^holdem([3-6])$/.exec(parts[0] ?? "");
  const count = multiMatch ? Number(multiMatch[1]) : 0;
  if (isCount(count)) {
    const players = count;
    const long = (text: string) => longMulti(text, players);
    if (parts.length < 4 + players) throw Error("That hand's code can't be read. Copy it whole, with nothing changed.");
    const [, stack = "", button = "", ...rest] = parts;
    const cards = rest.slice(0, players);
    const streets = rest.slice(players);
    const names = ["pre", "flop", "turn", "river"];
    const rows = streets.map((street, i) => {
      const isShow = street[0] === "!" && i === streets.length - 1;
      const [dealt = "", moves = "", ...more] = street.slice(isShow ? 1 : 0).split("/");
      const name = isShow ? "show" : names[i];
      if (!name || more.length || (moves && !MOVES_MULTI[players].test(moves)) || (dealt && !CARDS.test(dealt) && !DEALT_MULTI[players].test(dealt))) return undefined;
      return `street ${name}${moves ? ` "${long(moves)}"` : ""}${dealt ? (CARDS.test(dealt) ? ` cards=${dealt}` : ` deal="${long(dealt)}"`) : ""}`;
    });
    if (
      !streets.length ||
      rows.includes(undefined) ||
      !new RegExp(`^[${Array.from({ length: players }, (_, i) => i).join("")}]$`).test(button) ||
      !/^\d{1,9}$/.test(stack) ||
      cards.some((card) => card !== "-" && !CARDS.test(card))
    )
      throw Error("That hand's code can't be read. Copy it whole, with nothing changed.");
    const order = Array.from({ length: players }, (_, i) => (Number(button) + i) % players);
    const seats = order.map((logical) => `seat ${IDS[logical]} ${stack}${cards[logical] === "-" ? "" : ` ${cards[logical]}`}`);
    return [...seats, ...(rows as string[])];
  }
  const long = long2;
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
