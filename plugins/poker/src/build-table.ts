import { deepControl } from "./deep.ts";
import { background } from "./background.ts";
import { controlStyles } from "@openmente/simulation-sdk/controls";
import type { build, Built, Draft, Next } from "./build.ts";
import { bin, button, made, row, SUITS } from "./dom.ts";
import { GAMES, isStud } from "./games.ts";
import { replayTable } from "./lesson-table.ts";
import { draw } from "./motion.ts";
import type { App } from "./play-table.ts";
import { spotAt } from "./spot.ts";
import { presentation, readTable, type Hand } from "./table.ts";
import { theme } from "./theme.ts";

type Reply = Extract<ReturnType<typeof build>, { draft: Draft }>;
interface Kept {
  id: string;
  at: string;
  draft: Draft;
  isDone: boolean;
}
/** Beside the hands of the practice table, whose records are called otherwise. */
const NAMED = "built_";
const MOST_PLAYERS = 9;
const A_PAGE = 5;
const RANKS = "AKQJT98765432";
const RANK_NAMES: Record<string, string> = { A: "Ace", K: "King", Q: "Queen", J: "Jack", T: "Ten" };
const SUIT_NAMES: Record<string, string> = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" };
const said = (n: number) => n.toLocaleString("en-US");
/** 40000, 40,000, 40k or 1.25m. */
export function chipsIn(text: string): number {
  const [, n, unit] = /^\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*([km]?)\s*$/i.exec(text) ?? [];
  return n ? Math.round(Number(n.replaceAll(",", "")) * (unit ? (unit.toLowerCase() === "k" ? 1e3 : 1e6) : 1)) : NaN;
}
/** What a seat is called, from the button on; in Stud, simply by seat. */
export function placeOf(seat: number, count: number, game?: Built): string {
  if (isStud(game ?? "holdem")) return `Seat ${seat + 1}`;
  if (count === 2) return seat ? "Big blind" : "Button, small blind";
  return ["Button", "Small blind", "Big blind"][seat] ?? (seat === count - 1 ? "Cutoff" : seat === 3 ? "Under the gun" : `Under the gun +${seat - 3}`);
}
const mostFor = (game: Built) => (isStud(game) || game === "27" ? 8 : MOST_PLAYERS);
function cardSpans(text: string): HTMLElement[] {
  return (text.match(/../g) ?? []).map((card) =>
    made("span", `card${card !== "??" && /[dh]/.test(card[1]!) ? " red" : ""}`, card === "??" ? "?? " : card[0]! + SUITS[card[1]!]! + " "),
  );
}
const fresh = (): Draft => ({ title: "", game: "holdem", seats: ["P1", "P2"].map((name) => ({ name, stack: 20_000 })), blinds: [100, 200], ante: 0, log: [] });
/** A card as typed, or ?? for one nobody saw. */
function cardIn(text: string): string | undefined {
  const value = text.trim();
  if (value === "??") return "??";
  const match = /^([2-9tjqka])([cdhs])$/i.exec(value);
  return match ? match[1]!.toUpperCase() + match[2]!.toLowerCase() : undefined;
}
/** The known cards in a move of the builder's log. */
function cardsInMove(move: string): string[] {
  if (move[0] === "=" || move[0] === "+") return (move.slice(1).match(/../g) ?? []).filter((card) => card !== "??");
  if (move[0] === "d") {
    const at = move.indexOf(":");
    return at < 0 ? [] : (move.slice(at + 1).match(/../g) ?? []).filter((card) => card !== "??");
  }
  return [];
}
const drawName = (street: string) => (street === "draw1" ? "first draw" : street === "draw2" ? "second draw" : "third draw");

/** Sets up a hand the learner saw somewhere: the players, then every move at the table, and goes over it step by step. */
export function buildTable(
  root: HTMLElement,
  dark: boolean,
  app: Pick<App, "ask" | "analyze" | "record" | "records"> & { say(words: string): void; talk?: import("./pointing.ts").Talker },
  back: () => void,
  /** Plays on from a step of the hand; `again` comes back to it. */
  playOn: (block: string, step: number, again: () => void) => void,
) {
  let main: HTMLElement;
  /** Goes up with each page and each wait for an answer: one that comes after the learner has gone elsewhere is dropped. */
  let turns = 0;
  /** An empty page, with its heading. */
  function page(...elements: HTMLElement[]) {
    turns++;
    root.innerHTML = `<style>
      ${theme(dark)}
      ${controlStyles}
      main.build{padding-top:12px}
      .build>div:first-child:not(.board){margin:0}
      .build h2{font-size:16px;margin:4px 0 8px}
      .build p{margin:8px 0}
      .build .hint{font-size:13px;opacity:.8}
      .build .wrong{color:${dark ? "#ff9aa5" : "#b81f3a"};font-weight:600}
      .build .state{font-weight:600;margin-top:12px}
      .build label{display:grid;gap:3px;font-size:13px;flex:1 1 90px}
      .build input:not([type=checkbox]),.build select{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 58%,transparent);border-radius:9px;min-height:38px;padding:5px 8px;width:100%;box-sizing:border-box}
      .build select{background:var(--soft)}
      .build fieldset{border:1px solid var(--line);border-radius:12px;margin:10px 0;padding:4px 10px 8px;min-width:0}
      .build legend{font-size:12px;font-weight:600;color:var(--sim-accent);padding:0 4px}
      .build fieldset .sim-controls{margin:4px 0;align-items:flex-end}
      .build ul{list-style:none;margin:4px 0;padding:0}
      .build li{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--line);padding:8px 0}
      .build li>span:first-child{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
      .build li small{display:block;opacity:.75}
      .build li .sim-controls{margin:0;flex-wrap:nowrap}
      .build .card{white-space:nowrap;font-weight:600}
      .build .red{color:${dark ? "#ff9aa5" : "#b81f3a"}}
      .build button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;vertical-align:-3px}
      .build .main,.build .main:enabled:hover{background:var(--sim-accent);color:var(--sim-on-accent);border-color:transparent}
      .build .moves>*{flex:1 1 90px;min-height:42px}
      .build .moves input{flex:1 1 90px;min-width:0;width:90px}
      .build .cards button[aria-pressed=true]{background:var(--soft);border-color:var(--sim-accent);opacity:.65;text-decoration:line-through}
      .build .quiet button{font-weight:500;font-size:13px}
      .build .deck{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin:8px 0}
      .build .deck button{font:inherit;font-weight:600;color:inherit;padding:4px 0;min-height:36px;border:1px solid var(--line);border-radius:8px;background:var(--soft);cursor:pointer}
      .build .deck button.red{color:${dark ? "#ff9aa5" : "#b81f3a"}}
      .build .deck button:disabled{opacity:.3;cursor:default}
      .build .deck button:focus-visible{outline:2px solid var(--sim-accent);outline-offset:1px}
      .build .deck .gap{visibility:hidden}
      .build .deck button[aria-pressed=true]{background:var(--sim-accent);color:var(--sim-on-accent)}
    </style>`;
    main = made("main", "build");
    // A key held down makes one move, not one for each page it brings.
    main.addEventListener("keydown", (event) => event.repeat && (event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement && event.preventDefault());
    main.append(...elements);
    root.append(main);
  }
  const heading = (text: string) => {
    const element = made("h2", "", text);
    element.tabIndex = -1;
    return element;
  };
  const arrive = () => main.querySelector<HTMLElement>("h2,.moves .main,.deck button:enabled")?.focus({ preventScroll: true });

  const keep = (hand: Kept) => app.record(NAMED + hand.id, { draft: hand.draft, isDone: hand.isDone });
  async function list(from = 0, asked = "") {
    const turn = ++turns;
    const mine = main;
    let hands: Kept[] = [];
    let wrong = "";
    try {
      hands = (await app.records())
        .flatMap(({ id, at, data }) => {
          const { draft, isDone } = (data ?? {}) as Partial<Kept>;
          return id.startsWith(NAMED) && Array.isArray(draft?.seats) ? [{ id: id.slice(NAMED.length), at, draft, isDone: isDone === true }] : [];
        })
        .toSorted((a, b) => b.at.localeCompare(a.at));
    } catch {
      wrong = "Your hands couldn’t be read. Open this again to try once more.";
    }
    if (turn !== turns || !mine.isConnected) return;
    const first = Math.min(from, Math.max(0, Math.ceil(hands.length / A_PAGE) - 1) * A_PAGE);
    const rows = made("ul");
    for (const hand of hands.slice(first, first + A_PAGE)) {
      const { draft } = hand;
      const names = draft.seats.map(({ name }) => name).join(", ");
      const item = made("li");
      const what = made("span");
      what.append(made("strong", "", draft.title || names), made("small", "", `${GAMES[draft.game]?.title ?? ""}${draft.title ? ` · ${names}` : ""}${hand.isDone ? "" : " · not finished"}`));
      const open = button(hand.isDone ? "Look" : "Go on", () => void send(hand, { isLooked: hand.isDone }));
      open.setAttribute("aria-label", `${open.textContent}: ${draft.title || names}`);
      item.append(what, asked === hand.id
        ? row("asked", "Remove it for good?", button("Remove", () => (app.record(NAMED + hand.id, null), void list(first))), button("Keep", () => void list(first)))
        : row("", open, bin(`Remove ${draft.title || names}`, () => void list(first, hand.id))));
      rows.append(item);
    }
    const leaf = (text: string, to: number) => {
      const element = button(text, () => void list(to));
      element.disabled = to < 0 || to >= hands.length;
      return element;
    };
    page(
      heading("Hands you built"),
      made("p", "hint", "Saw a hand on TV? Set up the players, tap in each move as it was played, then go over it step by step and ask the tutor about it."),
      ...(wrong ? [made("p", "wrong", wrong)] : []),
      rows,
      ...(hands.length > A_PAGE ? [row("", leaf("Newer", first - A_PAGE), `${first / A_PAGE + 1} of ${Math.ceil(hands.length / A_PAGE)}`, leaf("Older", first + A_PAGE))] : []),
      row("moves", button("New hand", () => setup({ id: Math.random().toString(36).slice(2, 12), at: "", draft: fresh(), isDone: false }), "main"), button("Back to the table", back)),
    );
    if (asked) main.querySelector<HTMLElement>(".asked button")?.focus({ preventScroll: true });
    else arrive();
  }

  /** All 52, by suit. Those in play can't be chosen. */
  function deck(count: number, used: ReadonlySet<string>, chosen: string[], changed: (cards: string[]) => void, allowUnknown: boolean | ((chosen: readonly string[]) => boolean) = false) {
    const element = made("div", "deck");
    const canUnknown = () => (typeof allowUnknown === "function" ? allowUnknown(chosen) : allowUnknown);
    for (const suit of "shdc") {
      for (const rank of RANKS) {
        const card = rank + suit;
        const one = made("button", /[hd]/.test(suit) ? "red" : "", rank + SUITS[suit]!);
        one.type = "button";
        one.disabled = used.has(card) && !chosen.includes(card);
        one.setAttribute("aria-label", `${RANK_NAMES[rank] ?? rank} of ${SUIT_NAMES[suit]}`);
        one.setAttribute("aria-pressed", String(chosen.includes(card)));
        one.onclick = () => {
          if (chosen.includes(card)) chosen.splice(chosen.indexOf(card), 1);
          else if (chosen.length < count) chosen.push(card);
          one.setAttribute("aria-pressed", String(chosen.includes(card)));
          syncUnknown();
          changed(chosen);
        };
        element.append(one);
      }
      element.append(made("span", "gap"));
    }
    let unknown: HTMLButtonElement | undefined;
    const syncUnknown = () => { if (unknown) unknown.disabled = !canUnknown(); };
    if (typeof allowUnknown === "boolean" ? allowUnknown : allowUnknown([])) {
      unknown = made("button", "", "??");
      unknown.type = "button";
      unknown.setAttribute("aria-label", "Unknown card");
      unknown.title = "A card you didn’t see";
      unknown.onclick = () => {
        if (chosen.length >= count || !canUnknown()) return;
        chosen.push("??");
        syncUnknown();
        changed(chosen);
      };
      const back = made("button", "", "⌫");
      back.type = "button";
      back.setAttribute("aria-label", "Remove last card");
      back.title = "Remove the last card chosen";
      back.onclick = () => {
        if (!chosen.length) return;
        chosen.pop();
        syncUnknown();
        changed(chosen);
      };
      element.append(unknown, back);
      syncUnknown();
    }
    return element;
  }

  function field(label: string, value: string, changed: (text: string) => void, more: Partial<HTMLInputElement> = {}) {
    const element = made("label", "", label);
    const input = made("input");
    Object.assign(input, { value, autocomplete: "off", spellcheck: false, ...more });
    input.oninput = () => changed(input.value);
    element.append(input);
    return element;
  }
  function pick<T extends string>(label: string, options: [T, string][], now: T, chose: (value: T) => void) {
    const element = made("label", "", label);
    const select = made("select");
    for (const [value, text] of options) select.append(new Option(text, value, false, value === now));
    select.onchange = () => chose(select.value as T);
    element.append(select);
    return element;
  }

  /** The players, what they have, and the blinds or antes. `lost` moves would go with the changes, and the learner has been told. */
  function setup(hand: Kept, wrong = "", lost = 0) {
    const { draft } = hand;
    const amounts = { inputMode: "text", placeholder: "40k" } as const;
    // Nothing is no chips. What can't be read is less than that, and refused: the app passes no NaN on.
    const entered = (text: string) => (text.trim() ? (Number.isNaN(chipsIn(text)) ? -1 : chipsIn(text)) : 0);
    const amount = (label: string, now: number, changed: (n: number) => void) => field(label, now >= 0 ? said(now) : "", (text) => changed(entered(text)), amounts);
    if (!isStud(draft.game) && !draft.blinds) draft.blinds = draft.game === "27" ? [5, 10] : [100, 200];
    const players = made("div");
    let opened = -1;
    const seats = () => {
      const { dealt } = GAMES[draft.game];
      const used = new Set(
        [...draft.seats.flatMap(({ cards, shown }) => [cards ?? "", shown && shown !== "-" ? shown : ""]), ...draft.log.flatMap(cardsInMove)]
          .flatMap((cards) => cards.match(/../g) ?? [])
          .filter((card) => card !== "??"),
      );
      players.replaceChildren(
        ...draft.seats.map((seat, i) => {
          const box = made("fieldset");
          box.append(made("legend", "", placeOf(i, draft.seats.length, draft.game)));
          const show = button("", () => {
            opened = opened === i ? -1 : i;
            seats();
            players.querySelectorAll<HTMLElement>("[aria-expanded]")[i]?.focus({ preventScroll: true });
          });
          const label = () => show.replaceChildren(...(seat.cards ? cardSpans(seat.cards) : ["Add cards"]));
          label();
          show.setAttribute("aria-label", `Cards of ${seat.name || placeOf(i, draft.seats.length, draft.game)}${seat.cards ? `: ${seat.cards}` : ", not seen"}`);
          show.setAttribute("aria-expanded", String(opened === i));
          const out = bin(`Take out ${seat.name || placeOf(i, draft.seats.length, draft.game)}`, () => {
            draft.seats.splice(i, 1);
            opened = -1;
            seats();
          });
          out.disabled = draft.seats.length < 3;
          box.append(row("", field("Name", seat.name, (text) => (seat.name = text.trim()), { maxLength: 8 }), amount("Stack", seat.stack, (n) => (seat.stack = n)), show, out));
          if (opened === i)
            box.append(deck(dealt, used, seat.cards?.match(/../g) ?? [], (cards) => {
              if (cards.length) seat.cards = cards.join("");
              else delete seat.cards;
              delete seat.shown;
              label();
              if (cards.length === dealt) show.click();
            }, (cards) => draft.game === "27" || (isStud(draft.game) && cards.length < 2)));
          return box;
        }),
      );
      add.disabled = draft.seats.length >= mostFor(draft.game);
    };
    const unit = () => (isStud(draft.game) ? draft.bets?.[1] ?? 20 : draft.blinds?.[1] ?? 200) * 100 || 20_000;
    const add = button("Add a player", () => {
      let n = draft.seats.length + 1;
      while (draft.seats.some(({ name }) => name.toLowerCase() === `p${n}`)) n++;
      draft.seats.push({ name: `P${n}`, stack: unit() });
      seats();
    });
    const big = (n: number) => {
      // A stack nobody has changed goes with the blinds.
      if (!draft.blinds) return;
      const stacks = players.querySelectorAll<HTMLInputElement>("[inputmode]");
      for (const [i, seat] of draft.seats.entries()) {
        if (seat.stack !== draft.blinds[1] * 100 || n <= 0) continue;
        seat.stack = n * 100;
        stacks[i]!.value = said(seat.stack);
      }
      draft.blinds[1] = n;
    };
    const standard = !isStud(draft.game);
    seats();
    page(
      heading(hand.at || draft.log.length ? "The players" : "New hand"),
      row("", field("What is it?", draft.title, (text) => (draft.title = text), { maxLength: 60, placeholder: "Final table, 2026" })),
      row("", pick<Built>("Game", [
        ["holdem", "Texas Hold’em"],
        ["omaha", "Omaha, pot limit"],
        ["omaha8", "Omaha Hi/Lo, fixed limit"],
        ["stud", "Seven-Card Stud, fixed limit"],
        ["stud8", "Seven-Card Stud Hi/Lo, fixed limit"],
        ["27", "2–7 Triple Draw, fixed limit"],
      ], draft.game, (game) => {
        const wasStud = isStud(draft.game);
        draft.game = game;
        for (const seat of draft.seats) {
          delete seat.cards;
          delete seat.shown;
        }
        if (isStud(game)) {
          if (!wasStud) {
            draft.ante = GAMES[game].forced[0];
            draft.bringIn = GAMES[game].forced[1];
            draft.bets = [GAMES[game].bets![0]!, GAMES[game].bets!.at(-1)!];
          }
          delete draft.blinds;
        } else {
          if (wasStud || !draft.blinds) draft.blinds = game === "27" ? [5, 10] : [100, 200];
          if (wasStud) draft.ante = 0;
          delete draft.bringIn;
          delete draft.bets;
        }
        opened = -1;
        setup(hand);
      })),
      ...(standard
        ? [
            row("", amount("Small blind", draft.blinds![0], (n) => (draft.blinds![0] = n)), amount("Big blind", draft.blinds![1], big)),
            row("", amount("Ante", draft.ante, (n) => (draft.ante = n)), pick("Paid by", [["all", "Each player"], ["big", "The big blind"]], draft.isBigAnte ? "big" : "all", (who) => {
              if (who === "big") draft.isBigAnte = true;
              else delete draft.isBigAnte;
            })),
          ]
        : [
            row("", amount("Ante", draft.ante, (n) => (draft.ante = n)), amount("Bring-in", draft.bringIn ?? GAMES[draft.game].forced[1], (n) => (draft.bringIn = n))),
            row("", amount("Small bet", draft.bets?.[0] ?? GAMES[draft.game].bets![0]!, (n) => {
              draft.bets ??= [GAMES[draft.game].bets![0]!, GAMES[draft.game].bets!.at(-1)!];
              draft.bets[0] = n;
            }), amount("Big bet", draft.bets?.[1] ?? GAMES[draft.game].bets!.at(-1)!, (n) => {
              draft.bets ??= [GAMES[draft.game].bets![0]!, GAMES[draft.game].bets!.at(-1)!];
              draft.bets[1] = n;
            })),
          ]),
      made("p", "hint", isStud(draft.game)
        ? "List the players in seat order, clockwise. Each player’s three cards are two face down and then the up card; use ?? for a down card you didn’t see. Amounts can be 40k or 1.2m."
        : "List the players from the button on, clockwise. Leave the cards out for hands you didn’t see. Amounts can be 40k or 1.2m; a stack you don’t know can stay at 100 big blinds."),
      players,
      row("", add),
      made("p", "wrong", wrong),
      row("moves", button(draft.log.length ? "Go on" : "Deal", () => void send(hand, { lost }), "main"), button("All hands", () => void list())),
    );
    main.querySelector(".wrong")!.setAttribute("role", "alert");
    if (wrong) main.querySelector(".wrong")!.scrollIntoView({ block: "nearest" });
    else arrive();
  }

  /** Has the hand played through as far as it goes, and shows what comes next, or has `refuse` say why it can't be. */
  async function send(hand: Kept, { isLooked = false, lost = 0, refuse = (why: string) => setup(hand, why) } = {}) {
    const turn = ++turns;
    const mine = main;
    let reply: ReturnType<typeof build> | null;
    try {
      reply = (await app.ask({ action: "build", hand: hand.draft })) as typeof reply;
    } catch {
      reply = null;
    }
    if (turn !== turns || !mine.isConnected) return;
    if (!reply) return refuse("The table didn’t answer. Try again.");
    if (!("draft" in reply)) return refuse(reply.error);
    const gone = hand.draft.log.length - reply.draft!.log.length;
    if (gone > lost) return setup(hand, `With these changes the last ${gone === 1 ? "move or card" : `${gone} moves and cards`} can’t stand. Go on again to lose them, or All hands to leave the hand as it was.`, gone);
    const now: Kept = { ...hand, draft: reply.draft!, isDone: reply.next!.does === "done" };
    if (!isLooked) keep(now);
    if (isLooked && now.isDone) look(now, reply as Reply);
    else table(now, reply as Reply);
  }

  const handIn = (block: string): Hand | undefined => {
    const table = readTable(block);
    return table.drill ? undefined : table.hand;
  };
  /** For the tutor: the hand, so that they can go over it together, and its rows, to show any part of it. The app cuts words at 2,000
   *  characters, and half the rows would draw another hand: those of a long one are left out. */
  const analyze = background(app.ask);
  const tell = (block: string, about: string, step: number, analysis?: string) => {
    const words = `The learner ${about}. It is a real hand they saw, not one they played: any player's decision may be gone over.`;
    const rows = ` To show it or its start, the figure is these rows, each on a line of its own, without the slashes: ${block.replaceAll("\n", " / ")}`;
    const save = (text: string) => app.say(text.length + rows.length < 2000 ? text + rows : text);
    if (analysis) return save(words + " " + analysis);
    save(words);
    analyze(main, block, step, words, save);
    if (step === -1) {
      const deep = deepControl(app.analyze, block, words, save, () => analyze(main, "", -1, "", () => {}));
      if (deep) main.append(deep);
    }
  };

  function table(hand: Kept, reply: Reply, wrong = "") {
    const { draft } = hand;
    const { next, block, used } = reply;
    const shown = handIn(block);
    if (!shown) return;
    const name = (seat: number) => draft.seats[seat]!.name;
    const step = (change: Partial<Draft>) => void send({ ...hand, draft: { ...draft, ...change } }, { refuse });
    const refuse = (why: string) => table(hand, reply, why);
    const move = (text: string, sent: string, className = "") => button(text, () => step({ log: [...draft.log, sent] }), className);
    const { status, rows } = asks(next);
    const undo = button("Take back", () => {
      const { won, ...rest } = draft;
      const at = draft.seats.findLastIndex(({ shown }) => shown);
      if (won) return void send({ ...hand, draft: won.length > 1 ? { ...rest, won: won.slice(0, -1) } : rest }, { refuse });
      if (at >= 0) return step({ seats: draft.seats.map(({ shown, ...seat }, i) => (i === at || !shown ? seat : { ...seat, shown })) });
      step({ log: draft.log.slice(0, -1) });
    });
    undo.disabled = !draft.log.length;
    const board = made("div", "board");
    const state = made("p", "state", status);
    state.setAttribute("aria-live", "polite");
    const refused = made("p", "wrong", wrong);
    refused.setAttribute("role", "alert");
    page(board, state, refused, ...rows, row("quiet", undo, button("Players", () => setup(hand)), button("All hands", () => void list())));
    if (reply.out) {
      const folded = isStud(draft.game) || draft.game === "27";
      const who = folded
        ? reply.out === 1 ? "1 player who folded at once isn’t" : `${reply.out} players who folded at once aren’t`
        : reply.out === 1 ? "1 player without a bet isn’t" : `${reply.out} players without a bet aren’t`;
      state.after(made("p", "hint", `${who} drawn, for room.`));
    }
    draw(board, presentation(shown, shown.frames.length - 1, dark).still.svg, true);
    tell(block, next.does === "done" ? "has just set up a hand" : "is setting up a hand, and is not done yet", -1, reply.analysis);
    main.querySelector<HTMLElement>(".moves .main,.deck button:enabled")?.focus({ preventScroll: true });

    function asks(next: Next): { status: string; rows: HTMLElement[] } {
      if (next.does === "move") {
        const { seat, call, pot, raise } = next;
        const moves = row("moves", move("Fold", "f"), call ? move(`Call ${said(call)}`, "c", "main") : move("Check", "k", "main"));
        const rows = [moves];
        if (raise) {
          const { min, max, all, isBet } = raise;
          const does = isBet ? "Bet" : "Raise to";
          if (min === max) moves.append(move(`${max === all ? "All in" : does} ${said(max)}`, `r${max}`));
          else {
            const input = made("input");
            Object.assign(input, { value: "", placeholder: said(min), autocomplete: "off" });
            input.setAttribute("aria-label", `${does}, from ${said(min)} to ${said(max)}`);
            const wrong = made("p", "wrong");
            wrong.setAttribute("role", "alert");
            const bet = button(does, () => {
              const to = input.value.trim() ? chipsIn(input.value) : min;
              if (to >= min && to <= max) step({ log: [...draft.log, `r${to}`] });
              else {
                wrong.textContent = `${does} from ${said(min)} to ${said(max)}, in all on this street.`;
                input.focus();
              }
            });
            input.onkeydown = (event) => event.key === "Enter" && !event.repeat && bet.click();
            rows.push(row("moves", input, bet, move(`${max === all ? "All in" : "Pot"} ${said(max)}`, `r${max}`)), wrong);
          }
        }
        return { status: `${name(seat)} to act. ${call ? `${said(call)} to call, ${said(pot)} in the pot.` : `${said(pot)} in the pot.`}`, rows };
      }
      if (next.does === "board") {
        const { street, count } = next;
        return {
          status: count > 1 ? `The ${street}: which ${count} cards?` : `The ${street}: which card?`,
          rows: [deck(count, new Set(used), [], (cards) => cards.length === count && step({ log: [...draft.log, `=${cards.join("")}`] }))],
        };
      }
      if (next.does === "deal") {
        const { street, seats: active } = next;
        const entries = active.map(() => "");
        const wrong = made("p", "wrong");
        wrong.setAttribute("role", "alert");
        const inputs: HTMLInputElement[] = [];
        const fields = active.map((seat, i) => {
          const label = made("label", "", `Card for ${name(seat)}`);
          const input = made("input");
          Object.assign(input, { value: "", placeholder: "4s or ??", autocomplete: "off", spellcheck: false });
          input.oninput = () => (entries[i] = input.value);
          input.onkeydown = (event) => event.key === "Enter" && !event.repeat && (event.preventDefault(), deal.click());
          label.append(input);
          inputs.push(input);
          return label;
        });
        const deal = button("Deal", () => {
          const cards: string[] = [];
          const usedNow = new Set(used);
          for (const [i, value] of entries.entries()) {
            const card = cardIn(value);
            if (!card) {
              wrong.textContent = "Each card is like 4s, or ?? if you didn’t see it.";
              inputs[i]!.focus();
              return;
            }
            if (card !== "??" && usedNow.has(card)) {
              wrong.textContent = `${card} is already in this hand.`;
              inputs[i]!.focus();
              return;
            }
            if (card !== "??") usedNow.add(card);
            cards.push(card);
          }
          step({ log: [...draft.log, `+${cards.join("")}`] });
        }, "main");
        return { status: `The ${street}: which card did each player get?`, rows: [row("moves", ...fields), wrong, row("moves", deal)] };
      }
      if (next.does === "first") {
        return {
          status: "Who acts first on this street?",
          rows: [row("moves", ...next.seats.map((seat) => button(name(seat), () => step({ log: [...draft.log, `~${seat}`] }))))],
        };
      }
      if (next.does === "draw") {
        const { seat, street, cards } = next;
        const chosen = new Set<number>();
        const values = new Map<number, string>();
        const wrong = made("p", "wrong");
        wrong.setAttribute("role", "alert");
        const panel = made("div", "sim-controls");
        let submit: HTMLButtonElement;
        const update = () => {
          const slots = [...chosen].toSorted((a, b) => a - b);
          panel.replaceChildren(
            ...slots.map((slot) => {
              const label = field(`Replacement for card ${slot}`, values.get(slot) ?? "", (text) => values.set(slot, text));
              label.querySelector("input")!.placeholder = "3h or ??";
              return label;
            }),
          );
          submit.textContent = slots.length ? `Draw ${slots.length}` : "Stand pat";
        };
        const picks = cards.map((card, i) => {
          const slot = i + 1;
          const face = card === "??" ? "??" : card[0]! + SUITS[card[1]!]!;
          const pick = button(`${slot}: ${face}`, () => {
            if (chosen.has(slot)) chosen.delete(slot);
            else chosen.add(slot);
            pick.setAttribute("aria-pressed", String(chosen.has(slot)));
            update();
          });
          pick.setAttribute("aria-pressed", "false");
          pick.setAttribute("aria-label", `Throw away card ${slot}${card === "??" ? ", unknown" : `, ${card}`}`);
          return pick;
        });
        submit = button("Stand pat", () => {
          const slots = [...chosen].toSorted((a, b) => a - b);
          const replacements: string[] = [];
          const usedNow = new Set(used);
          for (const slot of slots) {
            const text = (values.get(slot) ?? "").trim();
            const card = text ? cardIn(text) : "??";
            if (!card) {
              wrong.textContent = "Each replacement is like 3h, or ?? if you didn’t see it.";
              return;
            }
            if (card !== "??" && usedNow.has(card)) {
              wrong.textContent = `${card} is already in this hand.`;
              return;
            }
            if (card !== "??") usedNow.add(card);
            replacements.push(card);
          }
          step({ log: [...draft.log, slots.length ? `d${slots.join("")}:${replacements.join("")}` : "d"] });
        }, "main");
        update();
        return {
          status: `The ${drawName(street)}: ${name(seat)} to draw. Which cards did ${name(seat)} throw away?`,
          rows: [row("moves cards", ...picks), panel, wrong, row("moves", submit)],
        };
      }
      const tell = (seat: number, shown: string) => step({ seats: draft.seats.map((each, i) => (i === seat ? { ...each, shown } : each)) });
      if (next.does === "show") {
        const { dealt } = GAMES[draft.game];
        if (next.missing) {
          const missing = next.missing;
          const frame = shown!.frames.at(-1)!.seats.find((seat) => seat.id === name(next.seat));
          const base = frame ? [...frame.cards] : [];
          const picked = (cards: string[]) => {
            const hand = [...base];
            missing.forEach((slot, i) => (hand[slot] = cards[i]!));
            tell(next.seat, hand.join(""));
          };
          return {
            status: `What did ${name(next.seat)} have?`,
            rows: [deck(missing.length, new Set(used), [], (cards) => cards.length === missing.length && picked(cards)), row("moves", button("Not shown", () => tell(next.seat, "-")))],
          };
        }
        return {
          status: `What did ${name(next.seat)} have?`,
          rows: [deck(dealt, new Set(used), [], (cards) => cards.length === dealt && tell(next.seat, cards.join(""))), row("moves", button("Not shown", () => tell(next.seat, "-")))],
        };
      }
      if (next.does === "winner") return { status: `Nobody showed. Who won the pot of ${said(next.chips)}?`, rows: [row("moves", ...next.seats.map((seat) => button(name(seat), () => step({ won: [...(draft.won ?? []), seat] }))))] };
      if (next.does === "done") return { status: next.result, rows: [row("moves", button("Go over it", () => look(hand, reply), "main"))] };
      return { status: "", rows: [] };
    }
  }

  /** The finished hand, step by step, with the tutor told which step is shown. */
  function look(hand: Kept, reply: Reply, step = 0) {
    const { block } = reply;
    const shown = handIn(block);
    if (!shown) return;
    const say = (words: string, at: number) => tell(block, `goes over a hand they set up, and looks at this step: ${words}`, at, reply.before[at - 3] ?? (at === shown.frames.length - 1 ? reply.analysis : undefined));
    const change = button("Change it", () => table(hand, reply));
    const result = reply.next.does === "done" ? reply.next.result : "";
    replayTable(root, shown, dark, false, { step }, (snapshot, words) => say(words, (snapshot as { step: number }).step), {
      canFrom: (at) => spotAt(shown, at) !== undefined,
      play: (at) => playOn(block, at, () => look(hand, reply, at)),
    }, [made("p", "", `${result} Ask the tutor about any step: it sees the one you are on.`), row("", change, button("All hands", () => void list()), button("Back to the table", back))], app.talk);
    main = root.querySelector("main")!;
    say(presentation(shown, step).still.words, step);
    change.focus({ preventScroll: true });
  }

  page(heading("Hands you built"));
  void list();
}
