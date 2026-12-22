import { mount, type Player } from "figurefactory/mount";
import { inCheck, legalMoves, type Move, nameOf, play, type Position, squareOf, unplayable, writeFen } from "figurefactory-chess/rules";
import { type Board, figures, readBoard } from "./figure.ts";
import { written } from "./check.ts";

/**
 * The board on the page. It plays the moves the text is about, and from any point of them a learner can pick up a piece
 * and go on with their own, both sides, then come back. By hand, by touch or by keyboard; only legal moves are played.
 */

interface Shown {
  kind: string;
  block: string;
  dark: boolean;
}
declare const openmente: { onShow(draw: (root: HTMLElement, shown: Shown) => void): void };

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
.chess-below { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 2px 4px; }
.chess-below p { margin: 0; flex: 1 1 120px; min-width: 0; overflow-wrap: anywhere; }
.chess-below button { font: inherit; color: inherit; background: none; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 7px; padding: 3px 10px; cursor: pointer; }
.chess-hint { opacity: .7; font-size: 13px; }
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
  readonly #figure = made("div");
  readonly #squares = made("div", "chess-squares");
  readonly #below = made("div", "chess-below");
  readonly #said = made("p");
  readonly #buttons = new Map<number, HTMLButtonElement>();
  #player: Player | undefined;
  #id = 0;
  /** The learner's own line, from where they left the figure's; nothing while the figure's is shown. */
  #own: { from: number; positions: Position[]; sans: string[] } | undefined;
  #step = 0;
  /** Whether the figure was put back where the learner left it, not playing. */
  #still = false;
  /** Whether what a pawn becomes is being asked. */
  #choosing = false;
  #legal: Move[] = [];
  #picked: number | undefined;
  #focused = 0;

  constructor(root: HTMLElement, board: Board, dark: boolean) {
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
    // The player's own Replay plays no further than a move when the figure was mounted standing still.
    this.#figure.addEventListener("click", (event) => {
      if (!this.#still || (event.target as HTMLElement).textContent !== "Replay") return;
      event.stopPropagation();
      this.#lesson(undefined);
      [...this.#figure.querySelectorAll("button")].find((each) => each.textContent === "Replay")?.focus({ preventScroll: true });
    }, { capture: true });
    const holder = made("div", "chess-board");
    holder.append(this.#figure, this.#squares);
    this.#whole.append(made("style", "", STYLE), holder, this.#below);
    root.replaceChildren(this.#whole);
    this.#lesson(undefined);
  }

  get #position(): Position {
    return this.#own ? this.#own.positions.at(-1)! : this.#board.positions[this.#step]!;
  }

  /** The figure as the text has it, playing; or as it stood at `step`, when the learner comes back to it. */
  #lesson(step: number | undefined): void {
    this.#own = undefined;
    this.#still = step !== undefined;
    this.#step = step ?? 0;
    this.#draw(this.#board.script, (result) => mount(this.#figure, result, {
      autoplay: step === undefined,
      onStep: (at) => {
        this.#step = at;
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
    const rows = this.#board.script.split("\n").filter((row, k) => k === 0 || /^squares\b/.test(row));
    if (this.#board.view === "b") rows.push("view black");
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
    if (this.#buttons.size === 0) {
      for (const { square } of shown) {
        const element = button("", () => this.#choose(square, true));
        element.dataset["square"] = String(square);
        this.#buttons.set(square, element);
        this.#squares.append(element);
      }
      this.#focused = shown.at(-1)?.square ?? 0;
    }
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
    this.#picked = undefined;
    this.#legal = movesFrom(this.#position);
    this.#show();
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
    // A pawn at the end of the board: what it becomes is the learner's to say.
    const choices = PROMOTIONS.map((piece) => button(NAMES[piece.toUpperCase()]!, () => this.#played(fitting.find((move) => move.promotion === piece)!, moving)));
    this.#choosing = true;
    this.#said.textContent = "The pawn becomes a";
    this.#below.replaceChildren(this.#said, ...choices, button("Cancel", () => this.#giveUp()));
    choices[0]!.focus({ preventScroll: true });
  }

  #giveUp(): void {
    this.#arrange();
    this.#tell();
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  #played(move: Move, moving: boolean): void {
    const position = this.#position;
    const played = play(position, nameOf(move.from) + nameOf(move.to) + (move.promotion ?? ""));
    if (!played.ok) return;
    this.#own ??= { from: this.#step, positions: [position], sans: [] };
    this.#own.positions.push(played.position);
    this.#own.sans.push(played.san);
    this.#focused = move.to;
    const byKeyboard = this.#whole.contains(document.activeElement);
    this.#ownLine(moving);
    if (byKeyboard) this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  /** The line under the board: a hint while the figure is shown, and the learner's own moves once they make one. */
  #tell(): void {
    this.#choosing = false;
    if (!this.#own) {
      this.#below.replaceChildren(...(this.#board.positions.some((position) => movesFrom(position).length > 0) ? [made("p", "chess-hint", "Move a piece to try a line of your own.")] : []));
      return;
    }
    const { positions, sans, from } = this.#own;
    const first = positions[0]!;
    this.#said.textContent = `${sans.length ? `Your line: ${written(first.fullmove, first.turn, sans)}. ` : ""}${standing(this.#position)}`;
    const back = button("Take back", () => {
      this.#own!.positions.pop();
      this.#own!.sans.pop();
      if (this.#own!.sans.length === 0) this.#return(from);
      else {
        this.#ownLine(false);
        this.#below.querySelector("button")?.focus({ preventScroll: true });
      }
    });
    this.#below.replaceChildren(this.#said, back, button("Back to the figure", () => this.#return(from)));
  }

  #return(step: number): void {
    this.#lesson(step);
    // The button that was pressed is gone: the keyboard goes on from the board.
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  #key(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.#picked !== undefined) {
      this.#picked = undefined;
      this.#show();
      event.preventDefault();
      return;
    }
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!way) return;
    event.preventDefault();
    const seen = this.#board.view === "w" ? 1 : -1;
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
    const space = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(space, "svg");
    const use = document.createElementNS(space, "use");
    use.setAttribute("href", `#${this.#shape(piece)}`);
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("class", "chess-held");
    svg.style.width = svg.style.height = `${size}px`;
    svg.append(use);
    this.#whole.append(svg);
    return svg;
  }
}

openmente.onShow((root, { block, dark }) => {
  const board = readBoard(block);
  if (!("script" in board)) throw new Error(board.wrong.join(" "));
  new ChessBoard(root, board, dark);
});
