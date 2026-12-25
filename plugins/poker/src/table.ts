import { figureAt } from "@openmente/simulation-sdk/figures";
import { readWidget } from "@openmente/plugin-sdk";
import { createFigures } from "figurefactory";
import { poker } from "figurefactory-poker";
import { position } from "./position.ts";

export const BLOCK = "kind: poker.table\nspot: river-call-v1";
type Parsed = NonNullable<ReturnType<typeof poker.read>>;
export type Hand = Parsed & { opening: string };
type Table = { drill: true } | { drill: false; hand: Hand };

/** Keep reading, chip accounting and rendering on the same implementation as FigureFactory. */

function figureData(script: string): Hand {
  let parsed: Parsed | undefined;
  const reader = createFigures({
    kinds: [
      {
        ...poker,
        read(bag, report) {
          parsed = poker.read(bag, report);
          return parsed;
        },
      },
    ],
  });
  const result = reader.normalise(script);
  if (!result.ok || !parsed) throw Error(result.ok ? "Invalid poker table." : result.errors[0]);
  return { ...parsed, opening: script.split(/\nstreet\s/i, 1)[0]! };
}

export function readTable(text: string): Table {
  if (typeof text !== "string") throw Error("Expected poker.table.");
  const widget = readWidget(text);
  if (widget?.plugin !== "poker" || widget.kind !== "table") throw Error("Expected poker.table.");
  const fields = new Set<string>();
  const script: string[] = [];
  let drill = false;
  for (const raw of text.trim().split(/\r?\n/)) {
    const row = raw.trim();
    if (!row) continue;
    const field = /^(kind|title|spot)\s*:\s*(\S.*)$/i.exec(row);
    if (field) {
      const name = field[1]!.toLowerCase();
      if (fields.has(name)) throw Error("Duplicate table field.");
      fields.add(name);
      if (name === "spot") {
        if (field[2] !== "river-call-v1") throw Error("Unknown poker exercise.");
        drill = true;
      }
    } else {
      if (!/^(game|seat|street)\s+\S/i.test(row)) throw Error("Use game, seat and street rows.");
      if (!/^street\s/i.test(row) && script.some((each) => /^street\s/i.test(each))) throw Error("Put game and seat rows before the first street.");
      script.push(row);
    }
  }
  if (drill) {
    if (script.length) throw Error("The built-in exercise has a fixed setup.");
    return { drill: true };
  }
  return { drill: false, hand: figureData(["poker " + JSON.stringify(widget.title || "Poker"), ...script].join("\n")) };
}

type Frame = Parsed["frames"][number];
function drawFrame(opening: string, game: Hand["game"], chosen: Frame, dark: boolean) {
  const instance = createFigures({
    kinds: [
      {
        ...poker,
        steps: () => undefined,
        draw(data, setting) {
          // Only draw the selected snapshot. A complete SVG replay would contain future cards.
          return poker.draw({ ...data, game, frames: [chosen] }, setting);
        },
      },
    ],
  });
  return instance.renderFigure(opening, { maxWidth: 560, theme: dark ? "dark" : "light" });
}

export function presentation({ opening, game, frames, title }: Hand, index: number, dark = false) {
  return figureAt(frames, index, {
    draw: (frame) => drawFrame(opening, game, frame, dark),
    project: (frame, step) => visible(game, frame, step),
    describe: (view) => title + ". " + describe(view),
  });
}

let builtIn: Hand | undefined;
export function draw(dark = false) {
  builtIn ??= figureData(position.figure);
  return presentation(builtIn, builtIn.frames.length - 1, dark).still.svg;
}

export function handView(hand: Hand, index: number) {
  const step = hand.frames[index];
  if (!step) throw Error("That replay step does not exist.");
  return visible(hand.game, step, index);
}

function visible(game: Hand["game"], step: Frame, index: number) {
  const price = Math.max(...step.seats.map((seat) => seat.paid));
  return {
    game,
    street: step.street,
    action: step.action,
    pot: step.pot,
    board: step.board,
    step: index,
    seats: step.seats.map((s) => ({
      id: s.id,
      stack: s.stack,
      cards: s.folded ? [] : s.cards,
      folded: s.folded,
      paidThisStreet: step.street === "Showdown" ? 0 : s.paid,
      toMatch: s.folded || step.street === "Showdown" ? 0 : Math.min(s.stack, Math.max(0, price - s.paid)),
    })),
  };
}

export function describe(view: ReturnType<typeof handView>) {
  return [
    view.game,
    view.street,
    view.action,
    "Pot " + view.pot,
    view.board.length ? "Board " + view.board.join(" ") : "",
    ...view.seats.map(
      (s) =>
        s.id +
        (s.folded ? "" : " " + s.cards.join(" ")) +
        ", stack " +
        s.stack +
        (s.folded ? ", folded" : ", paid " + s.paidThisStreet + ", to match " + s.toMatch),
    ),
  ]
    .filter(Boolean)
    .join(". ");
}
