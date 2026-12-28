import { figureAt } from "@openmente/simulation-sdk/figures";
import { readWidget } from "@openmente/plugin-sdk";
import { createFigures } from "figurefactory";
import { pokerWithBurns as poker } from "figurefactory-poker";
import { rowsOf } from "./code.ts";
import { position } from "./position.ts";

export const BLOCK = "kind: poker.table\nspot: river-call-v1";
type Parsed = NonNullable<ReturnType<typeof poker.read>>;
export type Hand = Parsed & {
  opening: string;
  /** Its rows in full, also when it was given by its code. */
  block: string;
  /** Of the practice table: the opponent, who sits second, has the button. */
  isTheirButton: boolean;
};
type Table = { drill: true } | { drill: false; hand: Hand };

/** Keep reading, chip accounting and rendering on the same implementation as FigureFactory. */

function figureData(script: string): Hand {
  let parsed: Parsed | undefined;
  const rows = script.split("\n");
  const anteRows = rows.flatMap((row) => {
    const match = /^ante\s+(\d+)$/i.exec(row.trim());
    return match ? [Number(match[1])] : [];
  });
  if (anteRows.length > 1) throw Error("A table has one starting ante.");
  const ante = anteRows[0];
  let text = script;
  const originals = new Map<string, number>();
  let combined: { id: string; amount: number } | undefined;
  const awards: { id: string; verb: string; amount: number }[] = [];
  if (ante !== undefined) {
    if (ante < 1) throw Error("A starting ante must be at least one chip.");
    const cleaned = rows.filter((row) => !/^ante\s+\d+$/i.test(row.trim()));
    const streetOf = (row: string) => {
      const match = /^(street\s+\S+)(?:\s+"([^"]*)")?(.*)$/i.exec(row.trim());
      return match ? { head: match[1]!, actions: match[2]?.split(/\s+/).filter(Boolean) ?? [], rest: match[3] ?? "" } : undefined;
    };
    const antes: { id: string; amount: number }[] = [];
    for (const row of cleaned) {
      const street = streetOf(row);
      if (!street) continue;
      for (const word of street.actions) {
        const ant = /^([a-z][a-z0-9]{0,7}):a(\d+)$/i.exec(word);
        if (ant) antes.push({ id: ant[1]!, amount: Number(ant[2]) });
        const award = /^([a-z][a-z0-9]{0,7}):([whl])(\d+)$/i.exec(word);
        if (award) awards.push({ id: award[1]!, verb: award[2]!.toLowerCase(), amount: Number(award[3]) });
      }
    }
    const combos = antes.filter((one) => one.amount > ante);
    if (combos.length !== 1 || antes.some((one) => one !== combos[0] && one.amount > ante)) throw Error("A starting ante needs one combined ante action.");
    combined = combos[0]!;
    const individual = new Set(antes.filter((one) => one !== combined).map((one) => one.id.toLowerCase()));
    let seats = 0;
    text = cleaned
      .map((row) => {
        const seat = /^seat\s+([a-z][a-z0-9]{0,7})\s+(\d+)(.*)$/i.exec(row.trim());
        if (seat) {
          const [, id, given, rest] = seat;
          const original = Number(given);
          originals.set(id!, original);
          const sharedSeat = id!.toLowerCase() !== combined!.id.toLowerCase() && !individual.has(id!.toLowerCase());
          const stack = sharedSeat ? original - ante : original;
          if (stack < 1) throw Error("This hand's starting stacks can't hold its ante.");
          seats++;
          return `seat ${id} ${stack}${rest}`;
        }
        const street = streetOf(row);
        if (!street) return row;
        const actions = street.actions.filter((word) => !/^[a-z][a-z0-9]{0,7}:[whl]\d+$/i.test(word));
        const mapped = actions.map((word) => {
          const ant = /^([a-z][a-z0-9]{0,7}):a(\d+)$/i.exec(word);
          if (ant && ant[1]!.toLowerCase() === combined!.id.toLowerCase() && Number(ant[2]) === combined!.amount) return `${ant[1]}:a${ante}`;
          return word;
        });
        return `${street.head}${mapped.length ? ` "${mapped.join(" ")}"` : ""}${street.rest}`;
      })
      .join("\n");
    if (!seats) throw Error("A starting ante needs seats.");
  }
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
  const result = reader.normalise(text);
  if (!result.ok || !parsed) throw Error(result.ok ? "Invalid poker table." : result.errors[0]);
  if (combined) {
    const label = `${combined.id} · Antes ${ante}`;
    const at = parsed.frames.findIndex((frame) => frame.action === label);
    if (at < 1) throw Error("This hand's starting ante can't be read.");
    for (const frame of parsed.frames.slice(0, at)) {
      for (const seat of frame.seats) {
        const stack = originals.get(seat.id);
        if (stack !== undefined) seat.stack = stack;
      }
    }
    const extra = combined.amount - ante!;
    for (const frame of parsed.frames.slice(at)) frame.pot += extra;
    parsed.frames[at]!.action = `${combined.id} · Antes ${combined.amount}`;
    const names: Record<string, string> = { w: "Wins", h: "Wins high", l: "Wins low" };
    for (const award of awards) {
      const frame = structuredClone(parsed.frames.at(-1)!);
      const seat = frame.seats.find((one) => one.id.toLowerCase() === award.id.toLowerCase());
      if (!seat) throw Error("This hand's award can't be read.");
      seat.stack += award.amount;
      frame.pot -= award.amount;
      frame.actor = seat.id;
      frame.action = `${seat.id} · ${names[award.verb]} ${award.amount}`;
      parsed.frames.push(frame);
    }
  }
  return {
    ...parsed,
    opening: rows.filter((row) => !/^street\s/i.test(row) && !/^ante\s+\d+$/i.test(row.trim())).join("\n"),
    block: ["kind: poker.table", ...rows.slice(1)].join("\n"),
    isTheirButton: parsed.frames[0]!.seats.map((seat) => seat.id).join() === "You,Opponent" && /^street (?:pre|deal) "Opponent:p/m.test(script),
  };
}

export function readTable(text: string): Table {
  if (typeof text !== "string") throw Error("Expected poker.table.");
  const widget = readWidget(text);
  if (widget?.plugin !== "poker" || widget.kind !== "table") throw Error("Expected poker.table.");
  const fields = new Set<string>();
  const script: string[] = [];
  let drill = false;
  let coded: string[] | undefined;
  let mark: string | undefined;
  const setMark = (value: string) => {
    if (mark !== undefined) throw Error("Duplicate table field.");
    const quoted = /^"(.*)"$/.exec(value.trim());
    mark = (quoted ? quoted[1]! : value.trim()).replace(/"/g, "");
    if (!mark) throw Error("A mark row needs a seat, a card or pot.");
  };
  for (const raw of text.trim().split(/\r?\n/)) {
    const row = raw.trim();
    if (!row) continue;
    const field = /^(kind|title|spot|hand|mark)\s*:\s*(\S.*)$/i.exec(row);
    if (field) {
      const name = field[1]!.toLowerCase();
      if (name === "mark") { setMark(field[2]!); continue; }
      if (fields.has(name)) throw Error("Duplicate table field.");
      fields.add(name);
      if (name === "spot") {
        if (field[2] !== "river-call-v1") throw Error("Unknown poker exercise.");
        drill = true;
      }
      if (name === "hand") coded = rowsOf(field[2]!);
    } else if (/^mark\s+/i.test(row)) {
      setMark(row.replace(/^mark\s+/i, ""));
    } else {
      if (!/^(game|ante|pot|burn|seat|street)\s+\S/i.test(row)) throw Error("Use game, ante, pot, burn, seat, street and mark rows.");
      // FigureFactory leaves out a row whose name has a capital.
      script.push(row.replace(/^\S+/, (name) => name.toLowerCase()));
    }
  }
  if (drill) {
    if (script.length || coded || mark !== undefined) throw Error("The built-in exercise has a fixed setup.");
    return { drill: true };
  }
  if (coded && script.length) throw Error("A hand given by its code has no other rows.");
  const rows = [...(coded ?? script), ...(mark !== undefined ? [`mark ${JSON.stringify(mark)}`] : [])];
  return { drill: false, hand: figureData(["poker " + JSON.stringify(widget.title || "Poker"), ...rows].join("\n")) };
}

type Frame = Parsed["frames"][number];
/** FigureFactory gives the button to the first seat, which is the learner's, the nearest. Here it goes to whoever has it. */
export function buttonAt(svg: string, isButton: boolean): string {
  if (isButton) return svg;
  const disc = /<circle cx="-80"[^>]*\/><circle cx="-80"[^>]*\/><text x="-80"[^>]*>D<\/text>/;
  const [found] = disc.exec(svg) ?? [];
  if (!found) return svg;
  const [before, after] = svg.split(found) as [string, string];
  // Both badges are drawn one after the other: the opponent's ends the next group.
  const end = after.indexOf("</g>", after.indexOf("</g>") + 1);
  return (before + after.slice(0, end) + found + after.slice(end)).replace("You (dealer)", "You").replace(/Opponent, /, "Opponent (dealer), ");
}

function drawFrame(opening: string, game: Hand["game"], chosen: Frame, dark: boolean, marks: readonly string[] = []) {
  const instance = createFigures({
    kinds: [
      {
        ...poker,
        steps: () => undefined,
        draw(data, setting) {
          // Only draw the selected snapshot. A complete SVG replay would contain future cards.
          const all = [...new Set([...((data as { mark?: readonly string[] }).mark ?? []), ...marks])];
          return poker.draw({ ...data, game, frames: [chosen], mark: all } as Parameters<typeof poker.draw>[0], setting);
        },
      },
    ],
  });
  return instance.renderFigure(opening, { maxWidth: 560, theme: dark ? "dark" : "light" });
}

export function presentation({ opening, game, frames, title, isTheirButton, mark }: Hand, index: number, dark = false, marks: readonly string[] = []) {
  const all = [...new Set([...(mark ?? []), ...marks])];
  return figureAt(frames, index, {
    draw: (frame) => {
      const drawn = drawFrame(opening, game, frame, dark, marks);
      return drawn.ok ? { ...drawn, svg: buttonAt(drawn.svg, !isTheirButton) } : drawn;
    },
    project: (frame, step) => visible(game, frame, step),
    describe: (view) => title + ". " + describe(view) + (all.length ? `. Marked: ${all.join(" ")}.` : ""),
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
