import { mount, type Player } from "figurefactory/mount";
import { inCheck, legalMoves, type Move, nameOf, play, type Position, type Side, squareOf, START, unplayable, writeFen } from "figurefactory-chess/rules";
import { type Board, figures, type Pointed, readBoard } from "./figure.ts";
import { written } from "./check.ts";
import { type End, endOf, type Ended, gameOf, GIVEN_UP, LEAST, MOST, nextOwn, type Reply, replay, STEP } from "./played.ts";
import { counts, type Rating, ratingsOf, told as toldRating } from "./rating.ts";

/**
 * The board on the page. It plays the moves the text is about, and from any point of them a learner can pick up a piece
 * and go on with their own, both sides, then come back. By hand, by touch or by keyboard; only legal moves are played.
 *
 * From any point they can also play it out against the engine, as either side and at a rating they choose before it
 * begins, which is then the game's for good. A game is kept as it stands, to go on with when the board is shown again.
 */

interface Shown {
  kind: string;
  block: string;
  dark: boolean;
  /** It stands in a question that counts. */
  graded: boolean;
  /** It was opened by itself, from the goal's page: the app tells of what the tutor is asked with it open. */
  started?: boolean;
  /** It is a puzzle that counts: a move on it is the answer, given to the app, which has it graded once it is submitted. */
  answer?: { given: string | null; isOpen: boolean } | null;
  /** What was kept of this board, and of the board played on last. */
  kept: unknown;
  latest: unknown;
}
declare const openmente: { onShow(draw: (root: HTMLElement, shown: Shown) => void): void; ask(data: unknown): Promise<unknown>; keep(state: unknown, words: string): void; record(id: string, data: unknown): void; give(answer: string): void; records(): Promise<{ id: string; at: string; data: unknown }[]>; tell(data: Told): void; onTold(hear: (data: Told | null) => void): void; onTutor?(hear: (what: string) => void): void };

/**
 * What boards say to each other on the page. The one played on says where it stands (`live`), when it changes and when
 * asked (`who`); a board in a reply about just that position points at it (`show`) and has none of its own to look at.
 */
type Told = { who: true } | { live: string; by: string } | { show: Pointed; at: string; by: string; byHand: boolean };

/** A name for this board among those on the page; one made later comes later. */
const ME = `${Date.now()} ${Math.random().toString(36).slice(2)}`;

/** Where the pieces stand and who is to move: what makes two boards the same. */
const standingOf = (position: Position): string => writeFen(position).split(" ").slice(0, 2).join(" ");

const HUES: Readonly<Record<string, string>> = { rose: "#dc2626", green: "#16a34a", blue: "#2563eb", violet: "#7c3aed", orange: "#ea580c" };
const POINTING = "#f59e0b";
/** How long a step stands before the next, by how much there is to read, in milliseconds. */
const reading = (caption: string): number => Math.min(9000, 2200 + 55 * caption.length);

/** A game as it is kept. */
interface Kept extends Ended {
  /** Its name among the games kept. */
  id: string;
  /** Of the board it was played from, when that has one. */
  title?: string;
}
/** How a board is kept: its game, and when that is being looked back at, after how many moves. */
type Saved = Kept & { at?: number };
/** How long a move stands when a game is played back, in milliseconds, and how many games are listed on a page. */
const PACE = 1500;
const LISTED = 5;
/** Less sure than this, a rating is only a guess, and how unsure it is helps nobody. */
const ROUGH = 160;

let last = 0;
/** By the time it is made, so that later ones come later. */
const newId = (): string => `${(last = Math.max(last + 1, Date.now()))}-${Math.random().toString(36).slice(2, 8)}`;

function readKept(kept: unknown): Kept | undefined {
  const { id, start, moves, side, elo, title, resigned, fork, help } = (kept ?? {}) as Partial<Kept>;
  if (typeof start !== "string" || !Array.isArray(moves) || (side !== "w" && side !== "b") || typeof elo !== "number") return undefined;
  const counted = help && Array.isArray(help.asked) && help.asked.every((at) => typeof at === "number") && typeof help.back === "number";
  const marks = { ...(resigned === true ? { resigned } : {}), ...(fork === true ? { fork } : {}), ...(counted ? { help: { asked: [...help.asked], back: help.back } } : {}) };
  const game = { ...marks, ...(typeof title === "string" && title ? { title } : {}), id: typeof id === "string" ? id : newId(), start, moves, side, elo: Math.min(MOST, elo) };
  // Ratings under the least there is now were once offered: a finished game keeps what it was played at, another goes on at the least.
  return elo < LEAST && !gameOf(game)?.end ? { ...game, elo: LEAST } : game;
}

/** What is kept of a game, and nothing else of it. */
function bare({ id, start, moves, side, elo, title, resigned, fork, help }: Kept): Kept {
  return {
    id, start, moves: [...moves], side, elo, ...(title ? { title } : {}), ...(resigned ? { resigned } : {}), ...(fork ? { fork } : {}),
    ...(help ? { help: { asked: [...help.asked], back: help.back } } : {}),
  };
}

/** Whether there is something in a game to come back to: it can be read, has begun and isn't over. */
function isUnderWay(kept: Kept): boolean {
  // Both have moved: a first move alone is nothing to go back to.
  const game = kept.moves.length > 1 ? gameOf(kept) : undefined;
  return game !== undefined && !game.end;
}

/** Whether both have moved, and it can be read. */
const isGame = ({ start, moves }: Kept): boolean => moves.length > 1 && replay(start, moves) !== undefined;

function resultOf({ side }: Kept, end: End | undefined): string {
  if (!end) return "It isn't finished.";
  if (end.how === GIVEN_UP) return "You resigned.";
  return end.won === undefined ? `A draw: ${end.how}.` : end.won === side ? `You won, by ${end.how}.` : `The engine won, by ${end.how}.`;
}

/** What help there was in a game, in words; nothing when there was none, or nobody counted. */
function helpOf({ help }: Kept): string {
  if (!help) return "";
  const parts = [[help.asked.length, "question to the tutor", "questions to the tutor"], [help.back, "move taken back", "moves taken back"]] as const;
  return parts.flatMap(([count, one, many]) => (count ? [`${count} ${count === 1 ? one : many}`] : [])).join(", ");
}

/** The title a board was written with, from the first row of its script. */
const figureTitle = (script: string): string | undefined => /^chess "([^"]*)"/.exec(script)?.[1];

/** Where a learner who has never played starts. */
const FIRST_ELO = LEAST;

/** What a rating is like to play, roughly: it is the engine's own scale, not measured against people. */
function level(elo: number): string {
  return ([[1200, "beginner"], [1400, "casual player"], [1800, "club player"], [2200, "strong club player"], [2500, "master"], [2800, "grandmaster"]] as const).find(([below]) => elo < below)?.[1] ?? "stronger than any person";
}

/** The widest a board is drawn: the add-on's largest squares, with the names beside them. */
const MOST_WIDTH = 548;
/** How far a pointer goes, in pixels, before a press on a piece is a drag. */
const DRAG = 5;

const NAMES: Readonly<Record<string, string>> = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" };
const PROMOTIONS = ["q", "r", "b", "n"] as const;

const STYLE = `
.chess { font: 14px/1.45 system-ui, sans-serif; color: CanvasText; max-width: ${MOST_WIDTH}px; }
.chess-board { position: relative; }
.chess-squares { position: absolute; top: 0; left: 0; max-width: 100%; pointer-events: none; }
.chess-squares button { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 0; background: none; pointer-events: auto; cursor: default; -webkit-tap-highlight-color: transparent; }
.chess-squares button.mine { cursor: grab; touch-action: none; }
.chess-squares button:focus-visible { outline: 3px solid #2563eb; outline-offset: -3px; z-index: 1; }
.chess-squares button.picked { background: rgb(37 99 235 / .3); }
.chess-squares button.to { cursor: pointer; }
.chess-squares button.to::after { content: ""; position: absolute; inset: 35%; border-radius: 50%; background: rgb(15 23 42 / .45); }
.chess-squares button.to.takes::after { inset: 4%; background: none; border: 4px solid rgb(15 23 42 / .45); }
.chess-squares button.over { background: rgb(37 99 235 / .3); }
.chess-held { position: fixed; pointer-events: none; z-index: 2; }
.chess-dragging, .chess-dragging button { cursor: grabbing !important; user-select: none; -webkit-user-select: none; }
.chess-below, .chess-talk { box-sizing: border-box; display: grid; gap: 8px; align-content: start; padding: 10px 2px 4px; }
.chess-below p, .chess-talk p { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.chess-say { font-size: 15px; min-height: var(--say, 0); }
/* One row for everything that can be pressed: what goes back and forth at the left, what begins something at the right. */
.chess-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.chess-bar > .gap { flex: 1; }
.chess-bar > .count { min-width: 3.4em; text-align: center; opacity: .75; font-size: 13px; font-variant-numeric: tabular-nums; }
.chess-bar button { box-sizing: border-box; height: 32px; display: inline-flex; align-items: center; justify-content: center; font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: 8px; padding: 0 11px; cursor: pointer; white-space: nowrap; }
.chess-bar button.icon { width: 32px; padding: 0; }
.chess-bar button:hover { background: color-mix(in srgb, currentColor 9%, transparent); }
.chess-bar button[aria-disabled="true"] { opacity: .35; cursor: default; background: none; }
.chess-bar svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.chess-becomes { position: absolute; top: 0; left: 0; z-index: 3; max-width: 100%; border-radius: 14px; background: rgb(2 6 23 / .55); }
.chess-becomes button { position: absolute; margin: 0; padding: 0; border: 0; border-radius: 0; background: #f8fafc; cursor: pointer; }
.chess-becomes button:hover, .chess-becomes button:focus-visible { background: #fbbf24; outline: 0; }
.chess-becomes button svg { display: block; width: 100%; height: 100%; }
.chess-pieces { position: absolute; width: 0; height: 0; overflow: hidden; }
.chess-points { position: absolute; top: 0; left: 0; max-width: 100%; pointer-events: none; overflow: visible; }
.chess-points path { fill: none; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 1; stroke-dashoffset: 1; animation: chess-draw .55s ease-out forwards; }
.chess-points path.under { stroke: rgb(15 23 42 / .55); }
@keyframes chess-draw { to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .chess-points path { animation: none; stroke-dashoffset: 0; } }
.chess-talk { padding: 4px 0 4px 12px; border-left: 3px solid #f59e0b; }
.chess-hint { opacity: .7; }
.chess [hidden] { display: none; }
.chess-below .chess-right, .chess-below .chess-wrong { font-size: 15px; padding: 8px 12px; border-left: 3px solid #16a34a; }
.chess-below .chess-wrong { border-color: #dc2626; }
.chess-below .chess-state { font-size: 15px; font-weight: 600; }
.chess-below .chess-moves { max-height: 4.4em; overflow-y: auto; opacity: .8; font-size: 13px; }
.chess-level { display: grid; gap: 4px; padding: 2px 0; max-width: 420px; }
.chess-level > div { display: flex; flex-wrap: nowrap; gap: 8px; align-items: center; }
.chess-turns { max-height: 96px; overflow-y: auto; font-size: 13px; line-height: 24px; }
.chess-turns span { white-space: nowrap; margin-right: 8px; opacity: .95; }
.chess-turns button { font: inherit; color: inherit; background: none; border: 0; border-radius: 5px; padding: 0 3px; cursor: pointer; }
.chess-turns button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
.chess-turns button[aria-current] { background: #2563eb; color: #fff; }
.chess-games { padding: 14px 2px 4px; }
.chess-games h2 { font-size: 15px; margin: 0 0 6px; }
.chess-games h2 + .chess-rating { margin-bottom: 4px; }
.chess-rating { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
.chess-rating > div { border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 10px; padding: 10px 12px; display: grid; gap: 1px; }
.chess-rating strong { font-size: 24px; line-height: 1.25; font-variant-numeric: tabular-nums; }
.chess-rating small { opacity: .75; font-size: 12.5px; }
.chess-games summary { cursor: pointer; }
.chess-how { font-size: 13px; margin: 6px 0 16px; }
.chess-how p { margin: 6px 0 0; opacity: .85; }
.chess-how summary { opacity: .8; }
.chess-history { margin-top: 16px; }
.chess-history summary { font-size: 15px; font-weight: 700; }
.chess-games ul { list-style: none; margin: 6px 0; padding: 0; }
.chess-games li { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 0; border-top: 1px solid color-mix(in srgb, currentColor 13%, transparent); }
.chess-games li > div:first-child { flex: 1 1 150px; min-width: 0; }
.chess-games li small { display: block; opacity: .7; font-size: 12.5px; }
.chess-games .chess-bar { flex-wrap: nowrap; }
.chess-games .won { color: light-dark(#15803d, #4ade80); }
.chess-games .lost { color: light-dark(#b91c1c, #f87171); }
.chess-level input { flex: 1; min-width: 0; accent-color: #2563eb; }
/* Above the slider, not beside it: words of another length would make it wider or narrower under the hand. */
.chess-level output { font-weight: 600; font-variant-numeric: tabular-nums; }
/* Always two lines there, or the longest words alone would make a second. */
@media (max-width: 420px) { .chess-level > div:first-child { display: grid; gap: 0; } }
.chess-sides { display: flex; gap: 14px; margin: 0; padding: 0; border: 0; }
.chess-sides legend { float: left; padding: 0; margin-right: 14px; }
.chess-bar button.chess-go { background: #2563eb; border-color: #2563eb; color: #fff; }
`;

function made<K extends keyof HTMLElementTagNameMap>(name: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = text;
  return element;
}

function button(text: string, act: () => void): HTMLButtonElement {
  const element = made("button", "", text);
  element.type = "button";
  element.addEventListener("click", act);
  return element;
}

const ASKS = "Your move: answer on the board.";

const ICONS = {
  back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", again: "M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5", undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  close: "M6 6l12 12M18 6L6 18", plus: "M12 5v14M5 12h14", minus: "M5 12h14", first: "M18 5l-7 7 7 7M7 5v14", last: "M6 5l7 7-7 7M17 5v14", play: "M8 5l11 7-11 7z", pause: "M9 5v14M15 5v14",
  flag: "M6 21V4M6 5h11l-2.5 4L17 13H6",
  remove: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
} as const;

/** A button that is a sign, and says what it does to who points at it or hears it. */
function icon(name: keyof typeof ICONS, says: string, act: () => void): HTMLButtonElement {
  const element = button("", act);
  element.className = "icon";
  element.title = says;
  element.setAttribute("aria-label", says);
  const space = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(space, "svg");
  const path = document.createElementNS(space, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  element.append(svg);
  return element;
}

/** A piece by itself, from one that is drawn somewhere on the page. */
function drawn(shape: string): SVGSVGElement {
  const space = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(space, "svg");
  const use = document.createElementNS(space, "use");
  use.setAttribute("href", shape);
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.append(use);
  return svg;
}

/** Everything that can be pressed under a board, in one row. */
function bar(left: readonly HTMLElement[], right: readonly HTMLElement[] = []): HTMLElement {
  const row = made("div", "chess-bar");
  row.append(...left, ...(right.length ? [made("span", "gap"), ...right] : []));
  return row;
}

/** Back, where one is, and on; from the last step, again from the first. */
function stepper(step: number, steps: number, first: number, { back, next, again }: { back: () => void; next: () => void; again: () => void }): HTMLElement[] {
  // At the first it does nothing, but stays there for the keyboard that is on it.
  const before = icon("back", "Back", () => step > first && back());
  before.setAttribute("aria-disabled", String(step <= first));
  const on = step >= steps ? icon("again", "Show again", again) : icon("next", "Next", next);
  before.dataset["key"] = "back";
  on.dataset["key"] = "on";
  return [before, made("span", "count", `${step} / ${steps}`), on];
}

const sideOf = ({ turn }: Position): string => (turn === "w" ? "White" : "Black");

function movesFrom(position: Position): Move[] {
  return unplayable(position) === undefined ? legalMoves(position) : [];
}

/** How the game stands, in words. */
function standing(position: Position): string {
  const over = movesFrom(position).length === 0;
  if (over && unplayable(position) === undefined) return inCheck(position) ? "Checkmate." : "Stalemate.";
  return `${inCheck(position) ? "Check. " : ""}${sideOf(position)} to move.`;
}

class ChessBoard {
  readonly #board: Board;
  readonly #theme: "light" | "dark";
  readonly #width: number;
  readonly #whole = made("div", "chess");
  readonly #figure = made("div", "");
  readonly #squares = made("div", "chess-squares");
  readonly #below = made("div", "chess-below");
  readonly #said = made("p");
  readonly #buttons = new Map<number, HTMLButtonElement>();
  #player: Player | undefined;
  #id = 0;
  /** The learner's own line, from where they left the figure's; nothing while the figure's is shown. */
  #own: { from: number; positions: Position[]; sans: string[] } | undefined;
  /** The game against the engine that line is, when it is one: what is kept of it, and what the engine is doing. */
  #game: (Kept & { thinking: boolean; trouble: string; end: End | undefined }) | undefined;
  /** The game to go on with, while it isn't on the board. */
  #left: Kept | undefined;
  /** A game that is looked back at, all of it, and after how many of its moves. */
  #review: { game: Kept; positions: Position[]; sans: string[]; end: End | undefined; at: number; isPlaying: boolean } | undefined;
  #pace: ReturnType<typeof setTimeout> | undefined;
  /** Every game there is, the last first, where they are listed; and what the list shows now, so as not to make it again. */
  #games: (Kept & { at: string })[] = [];
  #couldNotRead = false;
  /** The game whose removal is being asked about. */
  #removing = "";
  /** It is the board of **Play chess**, there to play on, with the games and the rating under it: no figure to come back to. */
  readonly #isStarted: boolean;
  /** It is a puzzle that counts, and whether a move can still be given. */
  readonly #puzzle: { isOpen: boolean } | undefined;
  /** What the tutor was asked about and hasn't answered: which game, and for which of the learner's moves. */
  #question: { id: string; at: number } | undefined;
  /** Whether it is being asked if they give up. */
  #isGivingUp = false;
  readonly #list = made("section", "chess-games");
  #listed = "";
  /** Which page of the games is shown, from 0. */
  #page = 0;
  /** The side being chosen for a game that isn't begun yet, and where it would start. */
  /** The learner's answer to the move asked for, while it is what is on the board. */
  #answer: { isRight: boolean; shown: boolean } | undefined;
  readonly #holder = made("div", "chess-board");
  /** Where each square is in the drawing, whose size is `width` by `height`. */
  #drawnAt = { width: 0, height: 0, boxes: new Map<number, { x: number; y: number; w: number; h: number }>() };
  #points: SVGSVGElement | undefined;
  /** What the tutor pointed at last, and in which position: there again whenever that is on the board. */
  #shown: { at: string; points: Pointed } | undefined;
  #offered: { start: Position; side: Side; note?: HTMLElement } | undefined;
  /** Counts what was asked of the engine: an answer to anything but the last is too late. */
  #asked = 0;
  #elo = FIRST_ELO;
  readonly #level = made("div", "chess-level");
  readonly #slider = made("input");
  #step = 0;
  /** Whether what a pawn becomes is being asked. */
  #choosing = false;
  /** The choice, over the board. */
  #chooser: HTMLElement | undefined;
  #legal: Move[] = [];
  #picked: number | undefined;
  #focused = 0;

  constructor(root: HTMLElement, board: Board, { dark, kept, latest, started, answer }: Shown) {
    this.#isStarted = started === true;
    this.#puzzle = answer ? { isOpen: answer.isOpen } : undefined;
    this.#board = board;
    this.#theme = dark ? "dark" : "light";
    this.#width = Math.min(MOST_WIDTH, Math.max(200, root.clientWidth || MOST_WIDTH));
    this.#said.setAttribute("aria-live", "polite");
    this.#squares.setAttribute("role", "group");
    this.#squares.setAttribute("aria-label", "The board. Arrow keys go from square to square; Enter picks up a piece and puts it down.");
    this.#squares.addEventListener("keydown", (event) => this.#key(event));
    this.#squares.addEventListener("pointerdown", (event) => this.#press(event));
    this.#below.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.#choosing) this.#giveUp();
    });
    const last = answer ? undefined : readKept(kept);
    const game = last && gameOf(last);
    // A finished one is shown only where nothing else is.
    if (game && (this.#isStarted || (!game.end && game.moves.length > 0))) this.#left = last;
    const rated = (kept ?? latest ?? {}) as { elo?: unknown };
    this.#elo = typeof rated.elo === "number" ? Math.min(MOST, Math.max(LEAST, rated.elo)) : FIRST_ELO;
    this.#makeLevel();
    this.#holder.append(this.#figure, this.#squares);
    this.#whole.append(made("style", "", STYLE), this.#holder, this.#below, ...(this.#isStarted ? [this.#list] : []));
    root.replaceChildren(this.#whole);
    this.#lesson(undefined);
    this.#keepRoom();
    if (answer) {
      const given = answer.given === null ? undefined : play(this.#position, answer.given);
      if (!given?.ok) return;
      this.#own = { from: this.#step, positions: [this.#position, given.position], sans: [given.san] };
      this.#ownLine(false);
      return;
    }
    this.#takeOver(kept, last);
    // An app that is older doesn't say when the tutor helped.
    openmente.onTutor?.((what) => (what === "asked" ? this.#asks() : this.#wasHelped()));
    if (this.#isStarted) {
      openmente.onTold((told) => {
        if (told && "who" in told) this.#sayWhere();
        else if (told && "show" in told && told.at === standingOf(this.#position) && !this.#offered) {
          this.#shown = { at: told.at, points: told.show };
          this.#point(told.show);
        }
      });
    } else if (board.sans.length === 0 && board.points.some(({ arrows, marks }) => arrows.length + marks.length > 0) && !board.question) new Talk(this.#whole, [this.#holder, this.#below], board);
    // Opened to play: straight to the game that was left, or to a new one.
    if (!this.#isStarted) return;
    // As it was kept, so not kept again: that would make it the board used last.
    const at = (kept as Saved | null)?.at;
    const here = this.#left;
    if (here && typeof at === "number") this.#watch(here, { at, isPlaying: false, keep: false });
    else if (here) this.#set(here);
    else this.#offer(this.#position, false);
    // The engine moves only once it is known that the game didn't go on elsewhere.
    void this.#readGames().then(() => {
      if (here && this.#game?.id === here.id && this.#game.moves.length === here.moves.length) this.#play(this.#newest(here), { focus: false, keep: false });
    });
  }

  /**
   * There is room from the start for the longest of what will stand under the board: a conversation scrolls as it grows,
   * which would take the board from under the learner's hand.
   */
  #keepRoom(): void {
    const { question, captions } = this.#board;
    const shown = [...this.#below.childNodes];
    const high = (words: HTMLElement, ...more: HTMLElement[]): number => {
      this.#below.replaceChildren(words, ...more);
      return more.length ? this.#below.offsetHeight : words.offsetHeight;
    };
    const say = Math.max(0, ...captions.map((caption) => high(made("p", "chess-say", caption))));
    if (question) {
      const row = (): HTMLElement => bar([button("Try again", () => undefined)]);
      const longest = captions.reduce((a, b) => (b.length > a.length ? b : a), "");
      const steps = captions.length ? [made("p", "chess-hint", ASKS), bar(stepper(1, captions.length, 0, { back: () => undefined, next: () => undefined, again: () => undefined }))] : [];
      this.#below.style.minHeight = `${Math.max(steps.length ? high(made("p", "chess-say", longest), ...steps) : 0, high(made("p", "chess-right", `Right: Qxa8=Q#. ${question.right}`), row()), high(made("p", "chess-wrong", `Not Qxa8=Q#. ${question.wrong}`), row()))}px`;
    }
    this.#below.replaceChildren(...shown);
    // For the whole: a reply's steps are said in a place of their own.
    this.#whole.style.setProperty("--say", `${say}px`);
  }

  #sayWhere(): void {
    // While a game is only offered, what is on the board isn't one.
    openmente.tell({ live: this.#offered ? "" : standingOf(this.#position), by: ME });
  }

  /** Draws arrows and rings over the board, one after another, as a hand would. They go with the next move. */
  #point({ arrows, marks }: Pointed): void {
    this.#points?.remove();
    const { width, height, boxes } = this.#drawnAt;
    const space = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(space, "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("class", "chess-points");
    svg.setAttribute("aria-hidden", "true");
    svg.style.width = `${width}px`;
    const colour = (hue: string | undefined): string => (hue && HUES[hue]) || POINTING;
    const paths: { d: string; colour: string }[] = [];
    for (const { square, hue } of marks) {
      const box = boxes.get(square);
      if (!box) continue;
      const [x, y, r] = [box.x + box.w / 2, box.y + box.h / 2, box.w * 0.45];
      // A little past its own start, as a ring drawn by hand is.
      paths.push({ d: `M ${x - r * 0.35} ${y - r * 0.94} A ${r} ${r} 0 1 1 ${x - r * 0.6} ${y - r * 0.8} L ${x - r * 0.1} ${y - r}`, colour: colour(hue) });
    }
    for (const { from, to, hue } of arrows) {
      const [a, b] = [boxes.get(from), boxes.get(to)];
      if (!a || !b || from === to) continue;
      const [ax, ay, bx, by] = [a.x + a.w / 2, a.y + a.h / 2, b.x + b.w / 2, b.y + b.h / 2];
      const long = Math.hypot(bx - ax, by - ay);
      const [ux, uy, head] = [(bx - ax) / long, (by - ay) / long, a.w * 0.26];
      const [sx, sy, ex, ey] = [ax + ux * a.w * 0.2, ay + uy * a.w * 0.2, bx - ux * a.w * 0.12, by - uy * a.w * 0.12];
      const wing = (side: number): string => `${ex - ux * head + side * uy * head * 0.75} ${ey - uy * head - side * ux * head * 0.75}`;
      paths.push({ d: `M ${sx} ${sy} L ${ex} ${ey} L ${wing(1)} M ${ex} ${ey} L ${wing(-1)}`, colour: colour(hue) });
    }
    paths.forEach(({ d, colour: stroke }, k) => {
      for (const [name, wide] of [["under", 0.15], ["", 0.095]] as const) {
        const path = document.createElementNS(space, "path");
        path.setAttribute("d", d);
        path.setAttribute("pathLength", "1");
        path.setAttribute("class", name);
        if (!name) path.setAttribute("stroke", stroke);
        path.style.strokeWidth = String((boxes.values().next().value?.w ?? 0) * wide);
        path.style.animationDelay = `${k * 0.4}s`;
        svg.append(path);
      }
    });
    this.#points = svg;
    this.#holder.append(svg);
  }

  /** Whose side the board is seen from: in a game, the learner's. */
  get #view(): Side {
    return this.#game?.side ?? this.#review?.game.side ?? this.#board.view;
  }

  get #position(): Position {
    return this.#own ? this.#own.positions.at(-1)! : this.#board.positions[this.#step]!;
  }

  /** The figure as the text has it, playing; or as it stood at `step`, when the learner comes back to it. */
  #lesson(step: number | undefined): void {
    this.#own = undefined;
    this.#game = undefined;
    this.#endReview();
    this.#offered = undefined;
    this.#answer = undefined;
    this.#asked++;
    this.#step = step ?? 0;
    this.#draw(this.#board.script, (result) => mount(this.#figure, result, {
      autoplay: step === undefined,
      controls: false,
      onStep: (at) => {
        this.#step = at;
        if (this.#offered) this.#offered.start = this.#position;
        this.#arrange();
        this.#tell();
      },
    }));
    if (step !== undefined) this.#player?.go(step);
    this.#arrange();
    this.#tell();
  }

  /** The learner's line, with its last move made before their eyes, or just there when they put it there by hand. */
  #ownLine(moving: boolean): void {
    const { positions, sans } = this.#own!;
    const last = sans.at(-1);
    const rows = this.#board.script.split("\n").filter((row, k) => k === 0 || (!this.#game && !this.#review && /^squares\b/.test(row)));
    if (this.#view === "b") rows.push("view black");
    rows.push(`position "${writeFen(last === undefined ? positions.at(-1)! : positions.at(-2)!)}"`);
    if (last !== undefined) rows.push(`moves "${last}"`);
    this.#draw(rows.join("\n"), (result) => mount(this.#figure, result, { autoplay: false, controls: false }));
    if (last !== undefined) {
      this.#player?.go(moving ? 0 : 1);
      if (moving) this.#player?.next();
    }
    this.#arrange();
    this.#tell();
  }

  #draw(script: string, show: (result: Extract<ReturnType<typeof figures.renderFigure>, { ok: true }>) => Player | undefined): void {
    const result = figures.renderFigure(script, { theme: this.#theme, maxWidth: this.#width, id: `board${++this.#id}` });
    if (!result.ok) throw new Error(result.errors.join(" "));
    this.#player?.destroy();
    this.#figure.replaceChildren();
    this.#player = show(result);
    if (!this.#player) throw new Error("the board can't be shown");
    this.#place(result);
  }

  /** The squares, over the drawing's own: they scale with it. */
  #place({ width, height, places }: { width: number; height: number; places?: Readonly<Record<string, { x: number; y: number; w: number; h: number }>> }): void {
    this.#squares.style.width = `${width}px`;
    this.#squares.style.aspectRatio = `${width} / ${height}`;
    const shown = Object.entries(places ?? {}).map(([name, box]) => ({ square: squareOf(name)!, box })).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
    // A figure of a part of the board has fewer squares than a game on it.
    if (shown.length !== this.#buttons.size) {
      this.#buttons.clear();
      this.#squares.replaceChildren();
      for (const { square } of shown) {
        const element = button("", () => this.#choose(square, true));
        element.dataset["square"] = String(square);
        this.#buttons.set(square, element);
        this.#squares.append(element);
      }
      this.#focused = shown.at(-1)?.square ?? 0;
    }
    this.#drawnAt = { width, height, boxes: new Map(shown.map(({ square, box }) => [square, box])) };
    for (const { square, box } of shown) {
      const { style } = this.#buttons.get(square)!;
      style.left = `${(100 * box.x) / width}%`;
      style.top = `${(100 * box.y) / height}%`;
      style.width = `${(100 * box.w) / width}%`;
      style.height = `${(100 * box.h) / height}%`;
    }
  }

  /** What each square is now: whose piece stands on it, whether it can be picked up, whether what is held can go there. */
  #arrange(): void {
    this.#points?.remove();
    this.#points = undefined;
    if (this.#isStarted) this.#sayWhere();
    this.#picked = undefined;
    // In a game, only the learner's own pieces, when it is their turn.
    // While one is offered, the first move begins it; but not over a game that is still on the board.
    const side = this.#game?.side ?? this.#offered?.side ?? this.#position.turn;
    // A puzzle that counts takes one move: another once that is taken back.
    this.#legal = (this.#puzzle && (this.#own || !this.#puzzle.isOpen)) || this.#game?.end || (this.#review && !this.#offered) || (this.#game && this.#offered) || this.#position.turn !== side ? [] : movesFrom(this.#position);
    this.#show();
    if (this.#shown?.at === standingOf(this.#position) && !this.#offered) this.#point(this.#shown.points);
  }

  #show(): void {
    const { board } = this.#position;
    for (const [square, element] of this.#buttons) {
      const piece = board[square];
      const to = this.#picked === undefined ? undefined : this.#legal.find((move) => move.from === this.#picked && move.to === square);
      element.className = [
        this.#legal.some((move) => move.from === square) ? "mine" : "",
        square === this.#picked ? "picked" : "",
        to ? "to" : "",
        to?.captured !== undefined ? "takes" : "",
      ].filter(Boolean).join(" ");
      const stands = piece === undefined ? "empty" : `${piece < "a" ? "white" : "black"} ${NAMES[piece.toUpperCase()]}`;
      element.setAttribute("aria-label", `${nameOf(square)}, ${stands}${square === this.#picked ? ", picked up" : to ? ", can go here" : ""}`);
      element.tabIndex = square === this.#focused ? 0 : -1;
    }
  }

  /** A square pressed, or chosen by keyboard: it picks up what stands there, or puts down there what was picked up. */
  #choose(square: number, moving: boolean): void {
    this.#focused = square;
    const fitting = this.#picked === undefined ? [] : this.#legal.filter((move) => move.from === this.#picked && move.to === square);
    if (fitting.length > 0) {
      this.#move(fitting, moving);
      return;
    }
    // A pawn's choice left open is given up.
    this.#tell();
    const mine = this.#legal.some((move) => move.from === square);
    this.#picked = mine && square !== this.#picked ? square : undefined;
    if (mine) this.#hold();
    this.#show();
  }

  /** The figure stops where it is: its pieces must not move while one is in the learner's hand. */
  #hold(): void {
    if (this.#own || !this.#player) return;
    const [picked, legal] = [this.#picked, this.#legal];
    this.#player.go(this.#player.step);
    [this.#picked, this.#legal] = [picked, legal];
  }

  #move(fitting: readonly Move[], moving: boolean): void {
    if (fitting.length === 1) {
      this.#played(fitting[0]!, moving);
      return;
    }
    // A pawn at the end of the board: what it becomes is the learner's to say, there on the square, where they look.
    const { to, piece: pawn } = fitting[0]!;
    this.#chooser?.remove();
    const { width, height, boxes } = this.#drawnAt;
    const box = boxes.get(to)!;
    // Up only where there is room for four.
    const isAtTop = box.y + box.h / 2 < height / 2 || box.y < 3 * box.h;
    const layer = made("div", "chess-becomes");
    layer.style.width = `${width}px`;
    layer.style.aspectRatio = `${width} / ${height}`;
    layer.setAttribute("role", "group");
    layer.setAttribute("aria-label", "The pawn becomes a");
    layer.append(this.#pieces(pawn < "a"));
    const choices = PROMOTIONS.map((piece, k) => {
      const name = NAMES[piece.toUpperCase()]!;
      const one = button("", () => this.#played(fitting.find((move) => move.promotion === piece)!, moving));
      one.setAttribute("aria-label", name);
      one.title = name;
      const at = { left: box.x / width, top: (box.y + (isAtTop ? k : -k) * box.h) / height, width: box.w / width, height: box.h / height };
      for (const [side, share] of Object.entries(at)) one.style.setProperty(side, `${100 * share}%`);
      one.append(drawn(`#become-${pawn < "a" ? "w" : "b"}${piece.toUpperCase()}`));
      return one;
    });
    layer.append(...choices);
    // Anywhere else is no choice: the pawn stays where it was.
    layer.addEventListener("click", (event) => event.target === layer && this.#giveUp());
    layer.addEventListener("keydown", (event) => {
      const by = { ArrowDown: isAtTop ? 1 : -1, ArrowUp: isAtTop ? -1 : 1 }[event.key];
      if (event.key === "Escape") this.#giveUp();
      else if (by !== undefined) choices[(choices.indexOf(document.activeElement as HTMLButtonElement) + by + 4) % 4]!.focus({ preventScroll: true });
      else return;
      event.preventDefault();
    });
    this.#choosing = true;
    this.#chooser = layer;
    this.#holder.append(layer);
    this.#said.textContent = "Choose on the board what your pawn becomes.";
    this.#below.replaceChildren(this.#said, bar([button("Cancel", () => this.#giveUp())]));
    choices[0]!.focus({ preventScroll: true });
  }

  /** The four a pawn can become, to be drawn from: the board's own drawing has only the pieces that stand on it. */
  #pieces(isWhite: boolean): HTMLElement {
    const row = isWhite ? "QRBN3k/8/8/8/8/8/8/K7" : "qrbn3K/8/8/8/8/8/8/k7";
    const result = figures.renderFigure(`chess "Pieces"\nposition "${row} ${isWhite ? "w" : "b"} - - 0 1"`, { theme: this.#theme, id: "become" });
    const hidden = made("div", "chess-pieces");
    hidden.setAttribute("aria-hidden", "true");
    if (result.ok) hidden.innerHTML = result.svg;
    return hidden;
  }

  #giveUp(): void {
    this.#arrange();
    this.#tell();
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  #played(move: Move, moving: boolean): void {
    // Before anything is drawn again, which takes away what the keyboard is on.
    const byKeyboard = this.#whole.contains(document.activeElement);
    if (this.#offered) this.#begin();
    const position = this.#position;
    const played = play(position, nameOf(move.from) + nameOf(move.to) + (move.promotion ?? ""));
    if (!played.ok) return;
    this.#own ??= { from: this.#step, positions: [position], sans: [] };
    this.#own.positions.push(played.position);
    this.#own.sans.push(played.san);
    this.#focused = move.to;
    this.#answer = undefined;
    const { question } = this.#board;
    if (question && !this.#game && this.#own.sans.length === 1 && writeFen(position) === writeFen(this.#board.positions.at(-1)!)) {
      const isRight = question.answers.includes(played.san);
      this.#answer = { isRight, shown: false };
      openmente.keep(this.#left ? bare(this.#left) : { elo: this.#elo },
        `Asked for a move on a board in the conversation, the learner played ${played.san}, which is ${isRight ? "right" : `wrong: it is ${question.answers.join(" or ")}`}. The position they were asked about: ${writeFen(position)}`);
    }
    const { from, to, promotion } = move;
    this.#isGivingUp = false;
    this.#game?.moves.push(nameOf(from) + nameOf(to) + (promotion ?? ""));
    // Nobody counts what the tutor is asked with this board: from here on the game says nothing of that.
    if (this.#game && !this.#isStarted) delete this.#game.help;
    if (this.#game) this.#keep();
    this.#ownLine(moving);
    if (this.#puzzle) openmente.give(played.san);
    if (byKeyboard) this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
    if (this.#game) this.#engine();
  }

  #makeLevel(): void {
    const label = made("label", "", "Engine's rating (Elo)");
    const said = made("output");
    Object.assign(this.#slider, { type: "range", id: "chess-elo", min: String(LEAST), max: String(MOST), step: String(STEP), value: String(this.#elo) });
    label.htmlFor = "chess-elo";
    const tell = (): void => {
      said.textContent = `${this.#elo}, ${level(this.#elo)}`;
      this.#slider.setAttribute("aria-valuetext", said.textContent);
    };
    this.#slider.addEventListener("input", () => {
      this.#elo = Number(this.#slider.value);
      tell();
    });
    tell();
    // Dragged, it stops at every step; a step alone is easier pressed.
    const by = (name: "minus" | "plus", step: number): HTMLElement => icon(name, `${step < 0 ? "Lower" : "Raise"} by ${STEP}`, () => this.#setElo(Math.min(MOST, Math.max(LEAST, this.#elo + step))));
    const [head, row] = [made("div"), made("div", "chess-bar")];
    head.append(label, said);
    row.append(by("minus", -STEP), this.#slider, by("plus", STEP));
    this.#level.append(head, row);
  }

  #setElo(elo: number): void {
    this.#slider.value = String(elo);
    this.#slider.dispatchEvent(new Event("input"));
  }

  /** Puts something under the board. The keyboard stays on the button it was on, or goes to the board when that is gone. */
  #fill(...shown: Node[]): void {
    const nameIn = (element: Element | null): string => (element instanceof HTMLInputElement ? element.value : ((element as HTMLElement | null)?.dataset["key"] ?? element?.getAttribute("aria-label") ?? element?.textContent ?? ""));
    const on = this.#below.contains(document.activeElement) ? nameIn(document.activeElement) : undefined;
    this.#below.replaceChildren(...shown);
    if (on === undefined) return;
    const same = [...this.#below.querySelectorAll<HTMLElement>("button, input")].find((each) => nameIn(each) === on);
    (same ?? this.#buttons.get(this.#focused))?.focus({ preventScroll: true });
  }

  /** Offers a game from `start`, at a side and a rating to choose. The game on the board, if any, goes on until another is begun. */
  #offer(start: Position, focus: boolean): void {
    // After moves of their own, the side they began with.
    this.#pause();
    this.#offered = { start, side: this.#game?.side ?? this.#review?.game.side ?? this.#own?.positions[0]!.turn ?? start.turn };
    this.#answer = undefined;
    this.#arrange();
    this.#tell();
    if (focus) this.#below.querySelector<HTMLElement>("input:checked")?.focus({ preventScroll: true });
  }

  #tellOffer(): void {
    const offered = this.#offered!;
    const now = this.#game ?? this.#left;
    const isKept = now !== undefined && isUnderWay(now);
    // There already, as when the engine moves meanwhile: made again, it would take the slider out of a hand.
    if (offered.note && this.#below.contains(offered.note)) {
      offered.note.hidden = !isKept;
      return;
    }
    const note = made("p", "chess-hint", `The game you are in is kept, in Your games${this.#isStarted ? " below" : " under Play chess"}.`);
    note.hidden = !isKept;
    offered.note = note;
    const sides = made("fieldset", "chess-sides");
    sides.append(made("legend", "", "You play"));
    for (const [value, name] of [["w", "White"], ["b", "Black"]] as const) {
      const label = made("label", "", ` ${name}`);
      const input = made("input");
      Object.assign(input, { type: "radio", name: "chess-side", value, checked: value === offered.side });
      input.addEventListener("change", () => {
        offered.side = value;
        this.#arrange();
      });
      label.prepend(input);
      sides.append(label);
    }
    const go = button("Start the game", () => {
      this.#begin();
      this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
      this.#engine();
    });
    go.className = "chess-go";
    const cancel = button("Cancel", () => {
      this.#offered = undefined;
      if (this.#game) this.#setElo(this.#game.elo);
      this.#giveUp();
    });
    this.#fill(
      sides,
      this.#level,
      note,
      bar([go, ...(this.#isStarted && !this.#game && !this.#review ? [] : [cancel])]),
    );
  }

  /** Begins the game that is offered. */
  #begin(): void {
    const { start, side } = this.#offered!;
    const title = this.#isStarted ? "" : (figureTitle(this.#board.script) ?? "");
    this.#set({ id: newId(), ...(title ? { title } : {}), start: writeFen(start), moves: [], side, elo: this.#elo, ...(this.#isStarted ? { help: { asked: [], back: 0 } } : {}) });
    this.#keep();
  }

  /** Goes on with a game as it was left. */
  #play(kept: Kept, { focus, keep }: { focus: boolean; keep: boolean }): void {
    this.#set(kept);
    if (keep) this.#keep();
    if (focus) this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
    this.#engine();
  }

  /** Puts a game on the board, which `replay` has read before. */
  #set(kept: Kept): void {
    const { positions, sans, moves, end } = gameOf(kept)!;
    this.#own = { from: this.#own?.from ?? this.#step, positions, sans };
    this.#game = { ...kept, moves, thinking: false, trouble: "", end };
    this.#left = undefined;
    this.#offered = undefined;
    this.#endReview();
    this.#isGivingUp = false;
    this.#asked++;
    this.#setElo(kept.elo);
    this.#ownLine(false);
  }

  #keep(): void {
    const game = bare(this.#game!);
    // First, since the words tell of the rating it gives.
    this.#record(game);
    openmente.keep(game satisfies Saved, this.#inWords());
  }

  /** The game for the tutor. The position stands last: it is what the plugin works its facts out for. */
  #inWords(): string {
    const { side, elo } = this.#game!;
    const { positions, sans } = this.#own!;
    const first = positions[0]!;
    const end = this.#game!.end ?? endOf(positions);
    // The end of a long game says more than its start.
    const from = Math.max(0, sans.length - 60);
    const then = positions[from]!;
    const moves = sans.length ? ` Moves${from ? " (the last of them)" : ""}: ${written(then.fullmove, then.turn, sans.slice(from), Infinity)}.` : "";
    const state = end ? (end.won === undefined ? `Drawn: ${end.how}.` : `Over by ${end.how}: the learner ${end.won === side ? "won" : "lost"}.`) : `${positions.at(-1)!.turn === side ? "The learner" : "The engine"} is to move.`;
    return `The learner plays ${side === "w" ? "White" : "Black"} against the engine, which plays at about ${elo} Elo${from === 0 && writeFen(first) !== START ? `, from ${writeFen(first)}` : ""}.${moves} ${state}${this.#ratingInWords()} The position now: ${writeFen(positions.at(-1)!)}`;
  }

  /** The engine's move, when it is its turn. */
  #engine(): void {
    const game = this.#game!;
    game.end = gameOf(game)!.end;
    game.trouble = "";
    game.thinking = !game.end && this.#position.turn !== game.side;
    const asked = ++this.#asked;
    this.#tell();
    if (!game.thinking) return;
    const { start, moves, elo } = game;
    const ask = () => openmente.ask({ start, moves, elo });
    // Once more by itself: the first time after it was added, the system looks the engine over before it lets it start.
    ask().catch(() => new Promise((again) => setTimeout(again, 400)).then(() => (asked === this.#asked ? ask() : undefined))).then((answer) => {
      if (asked !== this.#asked) return;
      game.thinking = false;
      const { move, why } = answer as { move: Reply["move"]; why?: string };
      const played = move === null ? undefined : play(this.#position, move);
      if (!played?.ok) throw new Error(why ?? "The engine didn't answer.");
      this.#own!.positions.push(played.position);
      this.#own!.sans.push(played.san);
      game.moves.push(played.uci);
      game.end = endOf(this.#own!.positions);
      if (game.end) this.#isGivingUp = false;
      this.#keep();
      this.#ownLine(true);
    }).catch((error: Error) => {
      if (asked !== this.#asked) return;
      game.thinking = false;
      game.trouble = error.message;
      this.#tell();
    });
  }

  /** Back to the learner's last choice: their move is undone, and the engine's answer to it. */
  #takeBack(): void {
    const { positions, sans } = this.#own!;
    const game = this.#game!;
    // What is over stays as it was: this goes on as a game of its own.
    if (game.end) {
      game.id = newId();
      game.end = undefined;
      game.fork = true;
      // It may have been played at a rating there was once, under the engine's own.
      game.elo = Math.max(LEAST, game.elo);
      delete game.resigned;
    }
    if (game.help) game.help.back++;
    this.#isGivingUp = false;
    do {
      positions.pop();
      sans.pop();
      game.moves.pop();
    } while (positions.at(-1)!.turn !== game.side && sans.length > 0);
    this.#asked++;
    this.#keep();
    this.#ownLine(false);
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
    this.#engine();
  }

  /** Keeps a game for good, once both have moved. One that is over is never changed. */
  #record(game: Kept): void {
    const known = this.#games.find(({ id }) => id === game.id);
    if (game.moves.length < 2 && !known) return;
    if (known && (JSON.stringify(bare(known)) === JSON.stringify(bare(game)) || gameOf(known)?.end)) return;
    openmente.record(game.id, bare(game));
    this.#games = [{ ...bare(game), at: new Date().toISOString() }, ...this.#games.filter((each) => each !== known)];
  }

  /** The games there are. What was played here meanwhile is newer than what the answer says of it. */
  async #readGames(): Promise<void> {
    const before = new Set(this.#games);
    try {
      const found = await openmente.records();
      const here = this.#games.filter((game) => !before.has(game) || !found.some(({ id }) => id === game.id));
      const known = new Set(here.map(({ id }) => id));
      this.#games = [...here, ...found.flatMap(({ id, at, data }) => {
        const game = known.has(id) ? undefined : readKept(data);
        return game ? [{ ...game, id, at }] : [];
      })];
      this.#couldNotRead = false;
    } catch {
      this.#couldNotRead = true;
    }
    this.#listed = "";
    this.#tellGames();
  }

  /** A game as it stands now: it may have gone on, or ended, on another board. */
  #newest(game: Kept): Kept {
    const known = this.#games.find(({ id }) => id === game.id);
    if (!known) {
      this.#record(game);
      return game;
    }
    // What is kept for good is the newer, but where this goes on from it: then the last of it couldn't be kept.
    const goesOn = game.moves.length > known.moves.length && known.moves.every((move, k) => move === game.moves[k]);
    const isAhead = !goesOn || gameOf(known)?.end !== undefined;
    if (!isAhead) this.#record(game);
    return isAhead ? bare(known) : game;
  }

  async #resume(game: Kept): Promise<void> {
    const asked = ++this.#asked;
    await this.#readGames();
    if (asked === this.#asked) this.#play(this.#newest(game), { focus: true, keep: true });
  }

  /** What a board kept before games were: its game, and those begun before it. */
  #takeOver(kept: unknown, last: Kept | undefined): void {
    const { id, others } = (kept ?? {}) as { id?: unknown; others?: unknown };
    if (id !== undefined || (!last && !others)) return;
    const games = [...(Array.isArray(others) ? others : []).flatMap((each) => readKept(each) ?? []), ...(last ? [last] : [])].filter(isGame);
    for (const game of games) this.#record(game);
    openmente.keep(last ? bare(last) : { elo: this.#elo }, "");
  }

  /** Looks back at a game, from after `at` of its moves. */
  #watch(game: Kept, { at, isPlaying, keep }: { at: number; isPlaying: boolean; keep: boolean }): void {
    const { positions, sans, end } = gameOf(game)!;
    this.#game = undefined;
    this.#left = undefined;
    this.#offered = undefined;
    this.#answer = undefined;
    this.#asked++;
    this.#own ??= { from: this.#step, positions, sans };
    this.#review = { game: bare(game), positions, sans, end, at: 0, isPlaying };
    this.#turnTo(at, { byHand: false, keep });
  }

  #pause(): void {
    clearTimeout(this.#pace);
    if (this.#review) this.#review.isPlaying = false;
  }

  #endReview(): void {
    this.#pause();
    this.#review = undefined;
  }

  /** The game after `at` moves; by hand, it stays there. */
  #turnTo(at: number, { byHand = true, keep = true }: { byHand?: boolean; keep?: boolean } = {}): void {
    const review = this.#review!;
    const before = review.at;
    review.at = Math.min(review.sans.length, Math.max(0, Math.round(at)));
    if (byHand) this.#pause();
    this.#own = { from: this.#own!.from, positions: review.positions.slice(0, review.at + 1), sans: review.sans.slice(0, review.at) };
    if (keep) openmente.keep({ ...review.game, at: review.at } satisfies Saved, this.#reviewInWords());
    clearTimeout(this.#pace);
    if (review.isPlaying && review.at < review.sans.length) this.#pace = setTimeout(() => this.#turnTo(review.at + 1, { byHand: false }), PACE);
    else review.isPlaying = false;
    this.#ownLine(review.at === before + 1);
  }

  /** What the tutor is told of a game that is looked back at: all of it, and where in it the learner is. */
  #reviewInWords(): string {
    const { game, positions, sans, at, end } = this.#review!;
    const first = positions[0]!;
    const how = !end ? "that isn't finished" : end.won === undefined ? `that was drawn: ${end.how}` : `that they ${end.won === game.side ? "won" : "lost"} by ${end.how}`;
    return `The learner is looking back at a game ${how}. They had ${game.side === "w" ? "White" : "Black"}, against the engine at about ${game.elo} Elo${writeFen(first) === START ? "" : `, from ${writeFen(first)}`}. All its moves: ${written(first.fullmove, first.turn, sans, 160)}. They have it on the board ${at === 0 ? "at its start" : `just after ${this.#turnOf(at)}, move ${at} of ${sans.length} counting both sides`}.${this.#ratingInWords()} The position now: ${writeFen(positions[at]!)}`;
  }

  /** One move of the game looked back at, with its number. */
  #turnOf(at: number): string {
    const { positions, sans } = this.#review!;
    return written(positions[at - 1]!.fullmove, positions[at - 1]!.turn, [sans[at - 1]!]);
  }

  #tellReview(): void {
    const { game, positions, sans, at, end, isPlaying } = this.#review!;
    const by = at === 0 ? "" : positions[at - 1]!.turn === game.side ? "You" : "The engine";
    const isLast = at === sans.length;
    this.#said.textContent = at === 0 ? "The start of the game." : `${this.#turnOf(at)}: ${by === "You" ? "your move" : "the engine's"}.${isLast ? ` ${resultOf(game, end)}` : ""}`;
    const turns = made("div", "chess-turns");
    sans.forEach((san, k) => {
      const { fullmove, turn } = positions[k]!;
      if (turn === "w" || k === 0) turns.append(made("span", "", `${fullmove}${turn === "w" ? "." : "…"}`), " ");
      const one = button(san, () => this.#turnTo(k + 1));
      one.dataset["key"] = `move ${k + 1}`;
      if (k + 1 === at) one.setAttribute("aria-current", "true");
      turns.lastElementChild!.append(one);
    });
    const step = (name: "first" | "back" | "next" | "last", says: string, to: number, isOff: boolean): HTMLButtonElement => {
      const one = icon(name, says, () => isOff || this.#turnTo(to));
      one.dataset["key"] = name;
      one.setAttribute("aria-disabled", String(isOff));
      return one;
    };
    const run = isPlaying ? icon("pause", "Pause", () => {
      this.#pause();
      this.#tell();
    }) : icon("play", isLast ? "Play it again" : "Play it on", () => {
      this.#review!.isPlaying = true;
      this.#turnTo(isLast ? 0 : at + 1, { byHand: false });
    });
    run.dataset["key"] = "run";
    const goOn = !end && isLast ? [button("Resume", () => void this.#resume(game))]
      : endOf([positions[at]!]) ? []
      : [this.#isStarted ? button("Play from here", () => this.#offer(this.#position, true)) : icon("plus", "Play from here", () => this.#offer(this.#position, true))];
    const close = icon("close", this.#isStarted ? "Close this game" : "Back to the figure", () => {
      const { from } = this.#own!;
      if (!this.#isStarted && !end) this.#left = game;
      this.#return(from);
      if (!this.#isStarted) return;
      // Closed, it isn't what the board opens with next.
      openmente.keep({ elo: this.#elo }, "");
      this.#offer(this.#position, true);
    });
    this.#fill(this.#said, turns, bar([
      step("first", "To the start", 0, at === 0), step("back", "Back", at - 1, at === 0), run,
      step("next", "Next", at + 1, isLast), step("last", "To the end", sans.length, isLast), made("span", "count", `${at} / ${sans.length}`),
    ], [...goOn, close]));
    const now = turns.querySelector<HTMLElement>("[aria-current]");
    if (now) turns.scrollTop = now.offsetTop - turns.offsetTop - turns.clientHeight / 2;
  }

  /** The finished games there are, the first finished first. */
  #ratings(): { helped: Rating; alone: Rating } {
    return ratingsOf([...this.#games].sort((a, b) => a.at.localeCompare(b.at)));
  }

  #ratingInWords(): string {
    const { helped, alone } = this.#ratings();
    if (helped.games === 0) return "";
    return ` Their rating so far, a rough one on the engine's own scale, from ${helped.games} finished ${helped.games === 1 ? "game" : "games"}: ${toldRating(helped)} with your help${alone.games ? `, ${toldRating(alone)} on their own (from ${alone.games})` : ""}.`;
  }

  /** How strong the games say the learner is, by themselves and with help, and how that is come by. */
  #yourRating(isOpen: boolean): HTMLElement[] {
    const { helped, alone } = this.#ratings();
    const box = made("div", "chess-rating");
    if (helped.games === 0) {
      box.append(made("p", "chess-hint", "Finish a game from the start, and your rating shows here."));
      return [made("h2", "", "Your rating"), box];
    }
    const card = (name: string, rating: Rating, none: string): HTMLElement => {
      const one = made("div");
      const from = `from ${rating.games} ${rating.games === 1 ? "game" : "games"}`;
      const sure = rating.give > ROUGH ? `a rough guess, ${from}` : `give or take ${Math.round(rating.give / 10) * 10}, ${from}`;
      one.append(made("small", "", name), made("strong", "", rating.games ? toldRating(rating) : "Not yet"), made("small", "", rating.games ? sure : none));
      return one;
    };
    box.append(card("On your own", alone, "Help wasn't counted in the games so far. Finish another."), card("With help", helped, ""));
    const how = made("details", "chess-how");
    how.open = isOpen;
    how.append(made("summary", "", "How this is worked out"), made("p", "", "With help is what your results say, by the rating the engine played at. On your own takes off what help is worth: each question to the tutor and each move taken back counts as a move you had help with, and a win then counts as one against a weaker engine."), made("p", "", "It counts finished games from the usual start, resigned ones too. It is an estimate, on the engine's own scale: a club or a website would give you another number."));
    return [made("h2", "", "Your rating"), box, how];
  }

  /** Every game, under the board that is there to play on: to play back, go on with, or remove. */
  #tellGames(): void {
    if (!this.#isStarted) return;
    const on = this.#game?.id ?? this.#review?.game.id;
    const lastPage = Math.max(0, Math.ceil(this.#games.length / LISTED) - 1);
    this.#page = Math.min(this.#page, lastPage);
    const listed = JSON.stringify([on, this.#page, this.#removing, this.#couldNotRead, this.#games.map(({ id, moves, resigned, help }) => [id, moves.length, resigned, help])]);
    if (listed === this.#listed) return;
    this.#listed = listed;
    const nameOf = (element: Element | null): string => element?.getAttribute("aria-label") ?? element?.textContent ?? "";
    const was = this.#list.contains(document.activeElement) ? nameOf(document.activeElement) : undefined;
    if (this.#couldNotRead) {
      this.#list.replaceChildren(made("h2", "", "Your games"), made("p", "chess-hint", "Your games are kept, but couldn't be read just now."), bar([button("Try again", () => void this.#readGames())]));
      return;
    }
    if (this.#games.length === 0) {
      this.#list.replaceChildren();
      return;
    }
    const isOpen = (name: string): boolean => this.#list.querySelector<HTMLDetailsElement>(`.${name}`)?.open ?? false;
    const rows = made("ul");
    const from = this.#page * LISTED;
    for (const game of this.#games.slice(from, from + LISTED)) {
      const read = gameOf(game);
      if (!read) continue;
      const row = made("li");
      const what = made("div");
      const result = !read.end ? "Not finished" : read.end.won === undefined ? "Draw" : read.end.won === game.side ? "You won" : "You lost";
      const title = made("strong", read.end?.won === undefined ? "" : read.end.won === game.side ? "won" : "lost", result);
      const turns = Math.ceil(game.moves.length / 2);
      const day = new Date(game.at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      what.append(title, ` against ${game.elo}${game.id === on ? " (on the board)" : ""}`, made("small", "", [`${turns} ${turns === 1 ? "move" : "moves"} as ${game.side === "w" ? "White" : "Black"}`, day, helpOf(game), read.end && !counts(game) ? "not in your rating" : "", game.title].filter(Boolean).join(" · ")));
      const says = `${result} against ${game.elo}, ${day}`;
      const watch = icon("play", `Replay: ${says}`, () => {
        this.#watch(game, { at: 0, isPlaying: true, keep: true });
        this.#below.querySelector<HTMLElement>('[data-key="run"]')?.focus({ preventScroll: true });
      });
      const ask = (id: string) => () => {
        this.#removing = id;
        this.#tellGames();
      };
      // Asked once more, in its own place: a game is gone for good.
      const acts = this.#removing === game.id
        ? [button("Remove it", () => {
          this.#removing = "";
          this.#games = this.#games.filter(({ id }) => id !== game.id);
          openmente.record(game.id, null);
          this.#tellGames();
        }), button("Keep it", ask(""))]
        : [...(read.end || game.id === on ? [] : [button("Resume", () => void this.#resume(game))]), watch, ...(game.id === on ? [] : [icon("remove", `Remove: ${says}`, ask(game.id))])];
      if (this.#removing === game.id && counts(game)) what.append(made("small", "", "Removed, it no longer counts in your rating."));
      row.append(what, bar(acts));
      rows.append(row);
    }
    const turn = (name: "back" | "next", says: string, to: number): HTMLButtonElement => {
      const isOff = to < 0 || to > lastPage;
      const one = icon(name, says, () => {
        if (isOff) return;
        this.#page = to;
        this.#removing = "";
        this.#tellGames();
      });
      one.setAttribute("aria-disabled", String(isOff));
      return one;
    };
    const pages = lastPage > 0 ? [bar([turn("back", "Newer games", this.#page - 1), made("span", "count", `${from + 1}–${Math.min(from + LISTED, this.#games.length)} of ${this.#games.length}`), turn("next", "Older games", this.#page + 1)])] : [];
    const history = made("details", "chess-history");
    history.open = isOpen("chess-history");
    history.append(made("summary", "", `Your games (${this.#games.length})`), rows, ...pages);
    this.#list.replaceChildren(...this.#yourRating(isOpen("chess-how")), history);
    if (was === undefined || this.#list.contains(document.activeElement)) return;
    // Folded away, a game's buttons can't be gone on from.
    const all = [...this.#list.querySelectorAll<HTMLElement>(history.open ? "button, summary" : "summary")];
    (all.find((each) => nameOf(each) === (this.#removing && history.open ? "Keep it" : was)) ?? (history.open ? rows.querySelector("button") : all.at(-1)))?.focus({ preventScroll: true });
  }

  /** The learner asks the tutor with this board open: about the move they are to make, in the game on it or looked back at. */
  #asks(): void {
    const game = this.#game ?? this.#review?.game;
    this.#question = game && !gameOf(game)?.end ? { id: game.id, at: nextOwn(game.start, game.moves, game.side) } : undefined;
  }

  /** And was answered: that move isn't theirs alone, though they may have made it, or begun another game, meanwhile. */
  #wasHelped(): void {
    const { id, at } = this.#question ?? {};
    this.#question = undefined;
    if (at === undefined) return;
    if (this.#game?.id === id) {
      if (this.#game!.end || !this.#game!.help) return;
      this.#game!.help.asked.push(at);
      this.#keep();
      return;
    }
    const known = this.#games.find((each) => each.id === id);
    if (!known?.help || gameOf(known)?.end) return;
    const changed = bare(known);
    changed.help!.asked.push(at);
    if (this.#review?.game.id === id) this.#review = { ...this.#review!, game: changed };
    this.#record(changed);
    this.#tellGames();
  }

  #resign(): void {
    const game = this.#game!;
    this.#isGivingUp = false;
    this.#asked++;
    game.resigned = true;
    game.thinking = false;
    game.trouble = "";
    game.end = gameOf(game)!.end;
    this.#keep();
    this.#arrange();
    this.#tell();
  }

  /** Asked once more: a game given up is lost. */
  #tellResigning(): void {
    const answer = (isSure: boolean) => () => {
      if (isSure) return this.#resign();
      this.#isGivingUp = false;
      this.#tell();
    };
    this.#said.textContent = "Resign? The game then counts as lost.";
    this.#fill(this.#said, bar([button("Resign", answer(true)), button("Keep playing", answer(false))]));
    // Not on the button of the same name: a key held down would give the game up.
    [...this.#below.querySelectorAll("button")].at(-1)?.focus({ preventScroll: true });
  }

  /** What the engine plays at: chosen as the game began, and only told from then on. */
  #rating(): HTMLElement {
    const shown = made("span", "count", `${this.#game!.elo} Elo`);
    shown.title = "The engine's rating, chosen when the game began. A new game can have another.";
    return shown;
  }

  /** The lines under a game: how it stands, its moves, and what can be done. */
  #tellGame(): void {
    const { side, end, thinking, trouble } = this.#game!;
    const { positions, sans } = this.#own!;
    const first = positions[0]!;
    const last = sans.at(-1);
    const check = !end && inCheck(this.#position) ? " Check." : "";
    if (end) this.#said.textContent = resultOf(this.#game!, end);
    else if (trouble) this.#said.textContent = trouble;
    else if (thinking) this.#said.textContent = `The engine is thinking…${check}`;
    else this.#said.textContent = `${last !== undefined ? `The engine played ${last}.` : ""}${check} Your move.`.trim();
    const moves = made("p", "chess-moves", sans.length ? written(first.fullmove, first.turn, sans, Infinity) : "");
    const mine = sans.some((_, k) => positions[k]!.turn === side);
    const newer = (): void => this.#offer(first, true);
    const leave = (): void => {
      this.#left = end || sans.length === 0 ? undefined : bare(this.#game!);
      this.#return(this.#own!.from);
    };
    if (this.#isGivingUp && !end) {
      this.#tellResigning();
      return;
    }
    const resign = !end && mine && sans.length > 1 ? [(this.#isStarted ? button : (says: string, act: () => void) => icon("flag", says, act))("Resign", () => {
      this.#isGivingUp = true;
      this.#tell();
    })] : [];
    const lookBack = (): void => this.#watch(bare(this.#game!), { at: 0, isPlaying: true, keep: true });
    const retry = trouble ? [button("Try again", () => this.#engine())] : [];
    const row = this.#isStarted
      ? bar([
        ...retry,
        ...(mine ? [button("Take back", () => this.#takeBack())] : []),
        button(end ? "Play again" : "New game", newer),
        ...resign,
        ...(end ? [button("Replay", lookBack)] : []),
      ], [this.#rating()])
      : bar([
        ...retry,
        ...(mine ? [icon("undo", "Take back", () => this.#takeBack())] : []),
        icon("plus", end ? "Play again" : "New game", newer),
        ...resign,
        ...(end ? [icon("again", "Replay the game", lookBack)] : []),
        icon("close", "Back to the figure", leave),
      ], [this.#rating()]);
    this.#fill(this.#said, ...(sans.length ? [moves] : []), row);
    moves.scrollTop = moves.scrollHeight;
  }

  /** Whether the move asked for is the one played, and why, at once. */
  #tellAnswer(): void {
    const { isRight, shown } = this.#answer!;
    const { from, sans } = this.#own!;
    const { right, wrong, answers } = this.#board.question!;
    this.#said.className = isRight ? "chess-right" : "chess-wrong";
    this.#said.textContent = isRight ? `${shown ? `It is ${sans[0]}.` : `Right: ${sans[0]}.`} ${right}` : `Not ${sans[0]}. ${wrong}`;
    const again = (): void => this.#return(from);
    const show = (): void => {
      const position = this.#board.positions[from]!;
      const played = play(position, answers[0]!);
      if (!played.ok) return;
      this.#own = { from, positions: [position, played.position], sans: [played.san] };
      this.#answer = { isRight: true, shown: true };
      this.#ownLine(true);
    };
    this.#fill(this.#said, isRight ? bar([icon("again", "Back to the question", again)], [button("Play from here", () => this.#offer(this.#position, true))]) : bar([button("Try again", again), button("Show me", show)]));
  }

  /** Under a puzzle that counts: the move given, and never what it is worth. */
  #tellGiven(isOpen: boolean): void {
    const given = this.#own?.sans[0];
    this.#said.textContent = given ? `Your answer: ${given}` : isOpen ? "Make your move on the board." : "";
    const back = icon("undo", "Take back", () => {
      if (!this.#own) return;
      this.#return(this.#own.from);
      openmente.give("");
    });
    back.setAttribute("aria-disabled", String(!given));
    this.#fill(this.#said, ...(isOpen ? [bar([back])] : []));
  }

  /** The line under the board: a hint while the figure is shown, and the learner's own moves once they make one. */
  #tell(): void {
    this.#choosing = false;
    this.#chooser?.remove();
    this.#chooser = undefined;
    this.#tellGames();
    this.#said.className = this.#review || (this.#game && !this.#game.trouble) ? "chess-state" : "chess-say";
    if (this.#offered) {
      this.#tellOffer();
      return;
    }
    if (this.#game) {
      this.#tellGame();
      return;
    }
    if (this.#review) {
      this.#tellReview();
      return;
    }
    if (this.#answer) {
      this.#tellAnswer();
      return;
    }
    if (this.#puzzle) {
      this.#tellGiven(this.#puzzle.isOpen);
      return;
    }
    const here = this.#position;
    const begin = (): void => {
      this.#hold();
      this.#offer(this.#position, true);
    };
    const canPlay = movesFrom(here).length > 0 && !endOf([here]);
    const playing = this.#left
      ? [button("Resume", () => void this.#resume(this.#left!)), ...(canPlay ? [icon("plus", "Play a new game from here", begin)] : [])]
      : canPlay ? [button("Play from here", begin)] : [];
    if (!this.#own) {
      this.#tellFigure(playing);
      return;
    }
    const { positions, sans, from } = this.#own;
    const first = positions[0]!;
    this.#said.textContent = `${sans.length ? `${written(first.fullmove, first.turn, sans)}. ` : ""}${standing(this.#position)}`;
    const back = icon("undo", "Take back", () => {
      this.#own!.positions.pop();
      this.#own!.sans.pop();
      if (this.#own!.sans.length === 0) this.#return(from);
      else this.#ownLine(false);
    });
    this.#fill(this.#said, bar([back, icon("close", "Back to the figure", () => this.#return(from))], playing));
  }

  /** Under the figure as the text has it: what the step says, or what can be done where it says nothing; its steps, and a game. */
  #tellFigure(playing: readonly HTMLElement[]): void {
    const { captions, question, positions } = this.#board;
    const canMove = positions.some((position) => movesFrom(position).length > 0);
    const step = this.#step;
    const asks = question ? ASKS : "";
    const caption = captions[step - 1] ?? "";
    this.#said.textContent = caption || asks || (canMove ? "Move a piece to try your own idea." : "");
    this.#said.className = caption ? "chess-say" : "chess-say chess-hint";
    const steps = captions.length ? stepper(step, captions.length, 0, {
      // By hand: from here on it doesn't go on by itself.
      back: () => this.#player?.go(this.#step - 1),
      next: () => {
        this.#hold();
        this.#player?.next();
      },
      again: () => this.#lesson(undefined),
    }) : [];
    const row = question ? steps : [...steps, ...playing];
    this.#fill(this.#said, ...(caption && asks ? [made("p", "chess-hint", asks)] : []), ...(row.length ? [bar(steps, question ? [] : playing)] : []));
  }

  #return(step: number): void {
    this.#lesson(step);
    // The button that was pressed is gone: the keyboard goes on from the board.
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  #key(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.#choosing) {
      this.#giveUp();
      event.preventDefault();
      return;
    }
    if (event.key === "Escape" && this.#picked !== undefined) {
      this.#picked = undefined;
      this.#show();
      event.preventDefault();
      return;
    }
    if (this.#review && !this.#offered) {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (by === undefined) return;
      event.preventDefault();
      this.#turnTo(this.#review.at + by);
      return;
    }
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!way) return;
    event.preventDefault();
    const seen = this.#view === "w" ? 1 : -1;
    const [file, rank] = [(this.#focused & 7) + seen * way[0]!, (this.#focused >> 3) + seen * way[1]!];
    const next = file < 0 || file > 7 || rank < 0 || rank > 7 ? undefined : this.#buttons.get(8 * rank + file);
    if (!next) return;
    this.#focused = 8 * rank + file;
    this.#show();
    next.focus();
  }

  #squareAt(x: number, y: number): number | undefined {
    const found = document.elementsFromPoint(x, y).find((element) => element instanceof HTMLElement && element.dataset["square"] !== undefined);
    return found && Number((found as HTMLElement).dataset["square"]);
  }

  /** A piece taken by hand: it follows the pointer, and is played where it is let go if it can go there. */
  #press(event: PointerEvent): void {
    const element = event.target as HTMLElement;
    const from = Number(element.dataset["square"]);
    if (event.button !== 0 || !event.isPrimary || !this.#legal.some((move) => move.from === from)) return;
    // Putting down what was picked up before is a press, not a drag.
    if (this.#picked !== undefined && this.#legal.some((move) => move.from === this.#picked && move.to === from)) return;
    // Before it can move: a figure still playing would take the piece from under the hand.
    this.#hold();
    const piece = this.#position.board[from]!;
    const box = element.getBoundingClientRect();
    let held: SVGSVGElement | undefined;
    let left: SVGElement | undefined;
    let over: HTMLElement | undefined;
    const follow = (moved: PointerEvent): void => {
      if (moved.pointerId !== event.pointerId) return;
      if (!held) {
        if (Math.hypot(moved.clientX - event.clientX, moved.clientY - event.clientY) < DRAG) return;
        this.#picked = from;
        this.#focused = from;
        this.#show();
        left = this.#drawn(piece, box);
        if (left) left.style.visibility = "hidden";
        held = this.#copy(piece, box.width);
        this.#whole.classList.add("chess-dragging");
      }
      held.style.left = `${moved.clientX - box.width / 2}px`;
      held.style.top = `${moved.clientY - box.height / 2}px`;
      over?.classList.remove("over");
      const at = this.#squareAt(moved.clientX, moved.clientY);
      over = at !== undefined && this.#legal.some((move) => move.from === from && move.to === at) ? this.#buttons.get(at) : undefined;
      over?.classList.add("over");
    };
    const end = (ended: PointerEvent): void => {
      if (ended.pointerId !== event.pointerId) return;
      for (const [name, act] of listening) element.removeEventListener(name, act);
      if (!held) return;
      held.remove();
      if (left) left.style.visibility = "";
      this.#whole.classList.remove("chess-dragging");
      over?.classList.remove("over");
      // The press that ends a drag is no click of its own.
      const swallow = (click: Event): void => click.stopPropagation();
      this.#squares.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => this.#squares.removeEventListener("click", swallow, { capture: true }));
      const to = ended.type === "pointerup" ? this.#squareAt(ended.clientX, ended.clientY) : undefined;
      const fitting = this.#legal.filter((move) => move.from === from && move.to === to);
      if (fitting.length > 0) this.#move(fitting, false);
      else {
        this.#picked = undefined;
        this.#show();
      }
    };
    const listening = [["pointermove", follow], ["pointerup", end], ["pointercancel", end]] as const;
    for (const [name, act] of listening) element.addEventListener(name, act);
    // At once: a quick hand is off the square before the first move is heard.
    element.setPointerCapture(event.pointerId);
  }

  /** The drawing's own piece on a square, to take away while a copy of it is in the hand. */
  #drawn(piece: string, box: DOMRect): SVGElement | undefined {
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    return [...this.#figure.querySelectorAll<SVGElement>(`use[href="#${this.#shape(piece)}"]`)].find((use) => {
      const at = use.getBoundingClientRect();
      return at.left < x && at.right > x && at.top < y && at.bottom > y;
    });
  }

  #shape(piece: string): string {
    return `board${this.#id}-${piece < "a" ? "w" : "b"}${piece.toUpperCase()}`;
  }

  #copy(piece: string, size: number): SVGSVGElement {
    const svg = drawn(`#${this.#shape(piece)}`);
    svg.setAttribute("class", "chess-held");
    svg.style.width = svg.style.height = `${size}px`;
    this.#whole.append(svg);
    return svg;
  }
}

/**
 * A board in a reply that is about the very position the learner has in front of them: its steps are said here, one after
 * another, and drawn on their board, and it says so. Which of the two it is, this or a board of its own, is settled once, before
 * anything shows, and from then on only the learner changes it: a board that came and went by itself looked broken.
 */
class Talk {
  readonly #own: readonly HTMLElement[];
  readonly #board: Board;
  readonly #at: string;
  /** Where each board that is played on stands. */
  readonly #live = new Map<string, string>();
  readonly #talk = made("div", "chess-talk");
  readonly #where = made("p", "chess-hint");
  readonly #caption = made("p", "chess-say");
  #isSettled = false;
  #step = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(whole: HTMLElement, own: readonly HTMLElement[], board: Board) {
    this.#own = own;
    this.#board = board;
    this.#at = standingOf(board.positions[0]!);
    this.#caption.setAttribute("aria-live", "polite");
    this.#talk.hidden = true;
    for (const element of own) element.hidden = true;
    whole.append(this.#talk);
    openmente.onTold((told) => {
      if (told === null) {
        // One of them is gone, and which isn't said: those still there say so.
        this.#live.clear();
        this.#ask();
      } else if ("live" in told) {
        this.#live.set(told.by, told.live);
        this.#look();
      } else if ("show" in told && (told.byHand || told.by > ME)) clearTimeout(this.#timer);
    });
    this.#ask();
  }

  get #isLive(): boolean {
    return [...this.#live.values()].includes(this.#at);
  }

  #ask(): void {
    openmente.tell({ who: true });
    // Time for an answer, before it is taken that there is none.
    setTimeout(() => (this.#isSettled ? this.#look() : this.#settle()), 300);
  }

  #settle(): void {
    this.#isSettled = true;
    if (this.#isLive) {
      this.#talk.hidden = false;
      this.#say(0);
    } else this.#unfold();
  }

  /** The board itself, in place of its words: there from now on. */
  #unfold(): void {
    clearTimeout(this.#timer);
    this.#talk.remove();
    for (const element of this.#own) element.hidden = false;
  }

  #look(): void {
    if (!this.#isSettled) {
      if (this.#isLive) this.#settle();
      return;
    }
    if (this.#talk.hidden || !this.#talk.isConnected) return;
    if (!this.#isLive) clearTimeout(this.#timer);
    // Only the words: a button made again while it is pressed would never hear of it.
    this.#tellWhere();
  }

  #tellWhere(): void {
    this.#where.textContent = this.#isLive ? "Shown on your board." : "Not on your board now.";
  }

  /** By hand: it stays there. */
  #go(step: number): void {
    clearTimeout(this.#timer);
    this.#show(step, true);
  }

  #say(step: number): void {
    this.#show(step);
    if (step < this.#board.points.length - 1) this.#timer = setTimeout(() => this.#say(step + 1), reading(this.#board.captions[step]!));
  }

  #show(step: number, byHand: boolean = false): void {
    this.#step = step;
    this.#tell();
    openmente.tell({ show: this.#board.points[step]!, at: this.#at, by: ME, byHand });
  }

  #tell(): void {
    const step = this.#step;
    const on = this.#talk.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset["key"] : undefined;
    this.#tellWhere();
    this.#caption.textContent = this.#board.captions[step]!;
    const open = button("Show board", () => {
      this.#unfold();
      this.#own[0]!.querySelector<HTMLElement>('button[tabindex="0"]')?.focus({ preventScroll: true });
    });
    open.dataset["key"] = "open";
    this.#talk.replaceChildren(this.#where, this.#caption, bar(stepper(step + 1, this.#board.points.length, 1, { back: () => this.#go(step - 1), next: () => this.#go(step + 1), again: () => this.#go(0) }), [open]));
    if (on) [...this.#talk.querySelectorAll<HTMLElement>("button")].find((each) => each.dataset["key"] === on)?.focus({ preventScroll: true });
  }
}

openmente.onShow((root, shown) => {
  const board = readBoard(shown.block);
  if (!("script" in board)) throw new Error(board.wrong.join(" "));
  // A question that counts is answered elsewhere, and says nothing of its answer here.
  new ChessBoard(root, shown.graded ? { ...board, question: undefined } : board, shown);
});
