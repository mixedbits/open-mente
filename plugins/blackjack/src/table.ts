import { readWidget } from "@openmente/plugin-sdk";
import { createFigures } from "figurefactory";
import { blackjack } from "figurefactory-blackjack";
import { isNatural, net, type Frame } from "./rules.ts";

const figures = createFigures({ kinds: [blackjack] });
export type Question = "total" | "count" | "action";
export function table(block: string) {
  const widget = readWidget(block);
  if (widget?.plugin !== "blackjack" || widget.kind !== "table") throw Error("Expected blackjack.table.");
  const fields = new Map<string, string>();
  for (const raw of block.trim().split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const row = /^\s*(kind|title|dealer|player|bet|moves|ask)\s*:\s*(\S.*)$/i.exec(raw);
    if (!row || fields.has(row[1]!.toLowerCase())) throw Error("Use one row per field.");
    fields.set(row[1]!.toLowerCase(), row[2]!.trim());
  }
  const bet = fields.get("bet") ?? "10";
  if (!/^\d{1,7}$/.test(bet)) throw Error("Use a whole-chip bet.");
  const deal = { type: "blackjack", player: fields.get("player"), dealer: fields.get("dealer"), bet: Number(bet) };
  const moves = fields.get("moves") ?? "";
  // Observe the public kind reader so replay, legality and settlement share one transition history.
  let frames: Frame[] = [];
  const reader = createFigures({
    kinds: [
      {
        ...blackjack,
        read(bag, out) {
          const parsed = blackjack.read(bag, out);
          if (parsed) frames = parsed.frames;
          return parsed;
        },
      },
    ],
  });
  const checked = reader.normalise({ ...deal, moves });
  if (!checked.ok || !frames.length) throw Error(checked.ok ? "Missing deal." : checked.errors[0]);
  const last = frames.at(-1)!;
  const seen = new Map<string, number>();
  for (const card of [...last.dealer, ...last.hands.flatMap((h) => h.cards)]) {
    const n = (seen.get(card) ?? 0) + 1;
    if (n > 6) throw Error("A six-deck shoe cannot contain seven copies of one card.");
    seen.set(card, n);
  }
  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!;
    if (prev.hands.every((h) => net(prev, h) !== null) && prev.dealer.length >= 2)
      throw Error("The dealer cannot draw after settlement.");
  }
  // The dealer looked first: with blackjack there, the hand was over before the player could do anything but stand.
  if (isNatural(last.dealer.slice(0, 2)) && moves.split("/")[0]!.trim().toLowerCase().replace(/^s$/, ""))
    throw Error("The dealer looks for blackjack before the player plays: with one, write only moves: s / and the hole card.");
  const question = fields.get("ask")?.toLowerCase();
  if (question !== undefined) {
    if (question !== "action" && question !== "total" && question !== "count") throw Error("Use total, count or action.");
    if (last.dealer.length !== 1 || last.hands.length !== 1 || last.hands[0]!.done)
      throw Error("Ask at a single unfinished player hand.");
  }
  return { question: question as Question | undefined, deal, moves: moves.split(/\s+/).filter(Boolean), frames };
}
export type Table = ReturnType<typeof table>;

export function visibleMoves(t: Table, index: number) {
  return t.moves.slice(0, index + (t.frames[index]!.dealer.length > 1 ? 1 : 0));
}
export function visibleBlock(t: Table, index: number) {
  const start = t.frames[0]!,
    moves = visibleMoves(t, index);
  const rows = [
    "kind: blackjack.table",
    "dealer: " + start.dealer[0],
    "player: " + start.hands[0]!.cards.join(""),
    "bet: " + t.deal.bet,
  ];
  if (moves.length) rows.push("moves: " + moves.join(" "));
  return rows.join("\n");
}
/** `width`: the room there is. FigureFactory draws a table from 300 wide; it is never drawn wider than 480 here. */
export function draw(t: Table, index: number, dark = false, width = 480) {
  // Only render the visible prefix. The add-on's timeline otherwise contains future cards.
  const words = visibleMoves(t, index);
  // A picture of one step doesn't name its parts, which Play goes by: a hand not played yet is drawn as before a stand.
  if (!words.length && !t.frames[index]!.hands[0]!.done) words.push("s");
  const picture = figures.renderFigure(
    { ...t.deal, ...(words.length ? { moves: words.join(" ") } : {}) },
    { maxWidth: Math.min(480, width), theme: dark ? "dark" : "light", ...(words.length ? { step: index } : {}) },
  );
  if (!picture.ok) throw Error("Cannot draw this deal.");
  return picture.svg;
}

const NAMES: Record<string, string> = { dealer: "Dealer", single: "Player", split0: "Hand 1", split1: "Hand 2" };
// A still has no graded flag. Always omit calculated scores and results from its visible and accessible labels.
export function cardsOnly(t: Table, index: number, dark = false, width = 480) {
  const f = t.frames[index]!;
  const words = [
    "Dealer " + f.dealer.join(" ") + (f.dealer.length === 1 ? " and one face-down card" : ""),
    ...f.hands.map((h, i) => "Hand " + (i + 1) + " " + h.cards.join(" ") + ", bet " + h.bet),
  ].join(". ");
  const svg = draw(t, index, dark, width)
    .replace(/aria-label="[^"]*"/, 'aria-label="' + words + '"')
    // Where there is little room a label has no name, and the plate under a result tells it by its color.
    .replace(/<g data-k="(dealer|single|split[01])x[^"]*"([^>]*)>(?:<path[^>]*>)?(<text[^>]*?) fill="[^"]*">[^<]*<\/text><\/g>/g, (_, hand: string, rest: string, text: string) => `<g${rest}>${text} fill="#fffaf1">${NAMES[hand]}</text></g>`)
    .replace(/>(Dealer|Player|Hand [12]) · [^<]*<\/text>/g, ">$1</text>");
  return { svg, words };
}
