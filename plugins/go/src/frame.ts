import { captured, draw, positionBlock, blockOf, standingOf } from "./board.ts";
import { glance, type Glance, headStart, mostHeadStart, pack, score, undo, unpack, winner, type End, type Match, type Saved } from "./match.ts";
import { bar, button, choices, icon, made } from "./parts.ts";
import { lesson, promptFor, type Question } from "./questions.ts";
import { RANKS, rankInWords } from "./ranks.ts";
import { at, columns, current, ended, group, other, play, read, turn, type Game, type Side } from "./rules.ts";
import { MOST_WIDTH, STYLE } from "./style.ts";
import { readWidget } from "@openmente/plugin-sdk";

/**
 * The board on the page. It plays the moves a text is about, and from any point of them the learner can go on with stones of
 * their own, both colors, then come back: by hand, by touch or by keyboard, and only where the rules allow. A stone pressed
 * shows its group's liberties.
 *
 * From any point they can also play it out against KataGo, at a rank chosen before the game begins and the game's from then on.
 * A game is kept as it stands, to go on with when the board is shown again, and one that is over never changes.
 */

interface Shown {
  block: string;
  dark: boolean;
  /** It stands in a question that counts. */
  graded: boolean;
  /** It was opened by itself, from the goal's page. */
  started?: boolean;
  /** It is a problem that counts: a point on it is the answer, given to the app, which has it graded once it is submitted. */
  answer?: { given: string | null; isOpen: boolean } | null;
  kept: unknown;
  latest: unknown;
}
declare const openmente: {
  onShow(draw: (root: HTMLElement, shown: Shown) => void): void;
  ask(data: unknown): Promise<unknown>;
  keep(state: unknown, words: string): void;
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
  give(answer: string): void;
  tell(data: Told): void;
  onTold(hear: (data: Told | null) => void): void;
  onTutor(hear: (what: string) => void): void;
};

/** What boards say to each other: where the one played on stands, and what one in a reply about that position points at. */
type Told = { who: true } | { live: string; by: string } | { show: string[]; at: string };

const ME = `${Date.now()} ${Math.random().toString(36).slice(2)}`;
const NAMES: Record<Side, string> = { black: "Black", white: "White" };
/** How long a move stands when it goes on by itself, in milliseconds. */
const PACE = 1300;
/** A line longer than this isn't played by itself: it is shown as it ends. */
const LONGEST = 40;
const LISTED = 6;
const FIRST_RANK = "18k";
const SIZES = [["9", "9×9"], ["13", "13×13"], ["19", "19×19"]] as const;
/** The most the app keeps of a figure's words, with a little to spare. */
const MOST_WORDS = 1950;

/** A game on the board, or looked back at. */
interface Played {
  game: Game;
  match: Match;
}
/** The last thing kept on a board: its game, and when that is looked back at, after how many moves. */
type Kept = Saved & { at?: number };
interface Listed extends Glance {
  at: string;
}

const newId = (): string => `go-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (v) => v.toString(16).padStart(2, "0")).join("")}`;
/** Whether both have moved. */
const isGame = ({ game, match }: Played): boolean => game.moves.length > match.from + 1;
const moveIn = (p: string): string => (p === "PASS" ? "passed" : `played ${p}`);

function resultOf(match: Match): string {
  const { end, side } = match;
  if (!end) return "It isn't finished.";
  if (end.how === "resigned") return "You resigned.";
  const won = winner(match);
  const count = `Black ${end.black}, White ${end.white}.`;
  if (won === "nobody") return `A draw. ${count}`;
  return `${won === side ? "You won" : "KataGo won"} by ${Math.abs(end.black - end.white)}. ${count}`;
}

function helpOf({ help }: Match): string {
  const parts = [[help.asked, "question to the tutor", "questions to the tutor"], [help.back, "move taken back", "moves taken back"]] as const;
  return parts.flatMap(([count, one, many]) => (count ? [`${count} ${count === 1 ? one : many}`] : [])).join(", ");
}

class GoBoard {
  readonly #original: Game;
  readonly #question: Question | undefined;
  readonly #shown: Shown;
  readonly #title: string;
  readonly #width: number;
  readonly #isStarted: boolean;
  readonly #whole = made("div", "go");
  readonly #holder = made("div", "go-board");
  readonly #figure = made("div");
  readonly #points = made("div", "go-points");
  /** To any move of a game looked back at. It stands by itself: what is below is made anew at each step, and one that is dragged has to stay. */
  readonly #seek = made("input", "go-seek");
  readonly #below = made("div", "go-below");
  readonly #said = made("p", "go-say");
  readonly #list = made("section", "go-games");
  readonly #buttons = new Map<string, HTMLButtonElement>();
  #focused = "";
  /** The figure's own line, after how many of its moves. */
  #step: number;
  /** The learner's own line, from a step of the figure. */
  #own: { from: number; game: Game } | undefined;
  #match: (Played & { thinking: boolean; trouble: string; count: Extract<End, { how: "count" }> | undefined; isUnsure: boolean }) | undefined;
  /** A game to go on with, while it isn't on the board. */
  #left: Played | undefined;
  #review: (Played & { at: number; isPlaying: boolean }) | undefined;
  #offered: { start: Game | undefined; side: Side; size: number; stones: number } | undefined;
  #rank = FIRST_RANK;
  #size = 9;
  #pace: ReturnType<typeof setTimeout> | undefined;
  /** Counts what was asked of KataGo: an answer to anything but the last is too late. */
  #asked = 0;
  #isGivingUp = false;
  #removing = "";
  #showsAll = false;
  #games: Listed[] = [];
  #couldNotRead = false;
  /** What the tutor pointed at last, and in which position. */
  #pointed: { at: string; points: string[] } | undefined;
  /** The group whose liberties are shown. */
  #chain: { stones: string[]; liberties: string[] } | undefined;
  /** What was made of the learner's answer to a question that counts for nothing. */
  #judged: { isRight: boolean; words: string } | undefined;
  /** The learner goes on from their answer, with stones of both sides. */
  #explores = false;
  /** The game the tutor was asked about, and hasn't answered on yet. */
  #waiting = "";

  constructor(root: HTMLElement, shown: Shown) {
    const { game, question } = lesson(shown.block);
    this.#shown = shown;
    this.#original = game;
    this.#question = shown.graded ? undefined : question;
    this.#isStarted = shown.started === true;
    this.#title = readWidget(shown.block)?.title || `Go, ${game.size}×${game.size}`;
    this.#width = Math.min(MOST_WIDTH, Math.max(240, root.clientWidth || MOST_WIDTH));
    const { length } = game.moves;
    const plays = length > 0 && length <= LONGEST && !question && !shown.answer && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.#step = plays ? 0 : length;
    this.#said.setAttribute("aria-live", "polite");
    this.#points.setAttribute("role", "group");
    this.#points.setAttribute("aria-label", "The board. Arrow keys go from point to point; Enter puts a stone there, or shows a group's liberties.");
    this.#points.addEventListener("keydown", (event) => this.#key(event));
    this.#holder.append(this.#figure, this.#points);
    Object.assign(this.#seek, { type: "range", min: "0", step: "1", hidden: true });
    this.#seek.setAttribute("aria-label", "Move of the game");
    this.#seek.addEventListener("input", () => this.#turnTo(Number(this.#seek.value)));
    // Taken hold of, it stays where it is: a game that is playing itself stops.
    this.#seek.addEventListener("pointerdown", () => this.#turnTo(this.#review!.at));
    this.#whole.append(made("style", "", STYLE), this.#holder, this.#seek, this.#below, ...(this.#isStarted ? [this.#list] : []));
    root.replaceChildren(this.#whole);
    if (shown.answer) {
      const { given } = shown.answer;
      if (given) this.#own = { from: this.#step, game: play(game, given) };
      this.#show();
      return;
    }
    const kept = shown.graded ? undefined : unpack(shown.kept);
    const latest = (shown.kept ?? shown.latest ?? {}) as Partial<Kept> & { rank?: unknown; size?: unknown };
    this.#rank = kept?.match.rank ?? unpack(shown.latest)?.match.rank ?? (typeof latest.rank === "string" && RANKS.includes(latest.rank) ? latest.rank : FIRST_RANK);
    this.#size = this.#isStarted ? (kept?.game.size ?? ([9, 13, 19].includes(Number(latest.size)) ? Number(latest.size) : 9)) : game.size;
    if (!this.#isStarted) {
      if (kept && !kept.match.end) this.#left = kept;
      this.#show();
      const begin = (): void => void (plays && this.#goOn());
      // One that marks something may be about the board the learner has open, however its writer wrote down how it came about.
      if (!shown.graded && !question && game.mark.length) new Talk(this.#whole, [this.#holder, this.#below], game, begin);
      else begin();
      return;
    }
    openmente.onTold((told) => {
      if (told && "who" in told) this.#sayWhere();
      else if (told && "show" in told && !this.#offered && told.at === standingOf(this.#now)) {
        this.#pointed = { at: told.at, points: told.show };
        this.#show();
      }
    });
    openmente.onTutor((what) => (what === "asked" ? (this.#waiting = this.#match?.match.id ?? "") : this.#wasHelped()));
    const reviewed = (shown.kept as Kept | null)?.at;
    if (kept && (kept.match.end || typeof reviewed === "number")) this.#watch(kept, typeof reviewed === "number" ? reviewed : kept.game.moves.length, false, false);
    else if (kept) this.#put(kept);
    else this.#offer(undefined, false);
    // KataGo moves only once it is known that the game didn't go on elsewhere.
    void this.#readGames().then(() => {
      if (kept && this.#match?.match.id === kept.match.id && this.#match.game.moves.length === kept.game.moves.length) {
        this.#put(this.#newest(kept));
        this.#goesOn();
      }
    });
  }

  /** What stands on the board. */
  get #now(): Game {
    if (this.#offered) return this.#offered.start ?? this.#start();
    if (this.#review) return at(this.#review.game, this.#review.at);
    return this.#match?.game ?? this.#own?.game ?? at(this.#original, this.#step);
  }

  /** The board a new game would begin with. */
  #start(): Game {
    const { size, stones, side } = this.#offered!;
    const given = side === "black" ? stones : 0;
    return read(["kind: go.board", `size: ${size}`, ...(given > 1 ? [`handicap: ${given}`, `black: ${headStart(size, given).join(" ")}`] : given === 1 ? ["komi: 0.5"] : [])].join("\n"));
  }

  #sayWhere(): void {
    openmente.tell({ live: this.#offered ? "" : standingOf(this.#now), by: ME });
  }

  /** Whether the learner's answer to the figure's question is on the board, and not a line they go on with. */
  get #isJudging(): boolean {
    return this.#question !== undefined && this.#own !== undefined && !this.#explores && !this.#match && !this.#offered && !this.#review;
  }

  /** Whose stone goes down next by the learner's hand, when one can. */
  get #hand(): Side | undefined {
    const now = this.#now;
    if (ended(now) || this.#isJudging) return undefined;
    if (this.#shown.answer) return this.#shown.answer.isOpen && !this.#own ? turn(now) : undefined;
    // One that counts and is answered elsewhere is only to look at.
    if (this.#shown.graded) return undefined;
    if (this.#offered) return turn(now) === this.#offered.side ? turn(now) : undefined;
    if (this.#match) return !this.#match.match.end && turn(now) === this.#match.match.side ? turn(now) : undefined;
    return this.#review ? undefined : turn(now);
  }

  /** Draws the board as it stands, and what is under it. */
  #show(): void {
    const now = this.#now;
    const last = now.moves.at(-1);
    const marks = !this.#shown.answer && this.#own || this.#match || this.#review || !now.mark.length ? (last && last !== "PASS" ? [last] : []) : now.mark;
    const { svg, width, height, places } = draw(now, { title: this.#isStarted ? "A game against KataGo" : this.#title, dark: this.#shown.dark, marks, width: this.#width });
    this.#figure.innerHTML = svg;
    this.#place(now.size, width, height, places ?? {});
    const hand = this.#hand;
    this.#points.className = `go-points ${hand ?? ""}`;
    const stones = current(now);
    const dead = new Set(this.#match?.count?.dead ?? (this.#match?.match.end?.how === "count" ? this.#match.match.end.dead : undefined) ?? (this.#review?.match.end?.how === "count" && this.#review.at === this.#review.game.moves.length ? this.#review.match.end.dead : []));
    const pointed = new Set(!this.#offered && this.#pointed?.at === standingOf(now) ? this.#pointed.points : []);
    for (const [p, element] of this.#buttons) {
      const stone = stones.get(p);
      const isLiberty = this.#chain?.liberties.includes(p) === true;
      const isChain = this.#chain?.stones.includes(p) === true;
      element.className = [hand && !stone ? "open" : "", stone && !this.#shown.graded && !this.#shown.answer ? "open" : "", isLiberty ? "liberty" : "", isChain ? "chain" : "", dead.has(p) ? "dead" : "", pointed.has(p) ? "pointed" : ""].filter(Boolean).join(" ");
      element.setAttribute("aria-label", `${p}, ${stone ? `${stone} stone` : "empty"}${dead.has(p) ? ", dead" : ""}${isLiberty ? ", a liberty" : ""}${pointed.has(p) ? ", pointed at" : ""}`);
      element.tabIndex = p === this.#focused ? 0 : -1;
    }
    if (this.#isStarted) this.#sayWhere();
    this.#tell();
    this.#tellGames();
  }

  /** The points, over the drawing's own: they scale with it. */
  #place(size: number, width: number, height: number, places: Readonly<Record<string, { x: number; y: number; w: number; h: number }>>): void {
    this.#points.style.width = `${width}px`;
    this.#points.style.aspectRatio = `${width} / ${height}`;
    if (this.#buttons.size !== size * size) {
      this.#buttons.clear();
      this.#points.replaceChildren();
      for (let rank = size; rank > 0; rank--)
        for (const file of columns.slice(0, size)) {
          const p = `${file}${rank}`;
          const element = button("", () => this.#press(p));
          element.dataset["point"] = p;
          this.#buttons.set(p, element);
          this.#points.append(element);
        }
      this.#focused = `${columns[size >> 1]}${(size >> 1) + 1}`;
    }
    for (const [p, element] of this.#buttons) {
      const box = places[p]!;
      Object.assign(element.style, { left: `${(100 * box.x) / width}%`, top: `${(100 * box.y) / height}%`, width: `${(100 * box.w) / width}%`, height: `${(100 * box.h) / height}%` });
    }
  }

  /** Puts something under the board. The keyboard stays on the button it was on, or goes to the board when that is gone. */
  #fill(...shown: HTMLElement[]): void {
    const nameOf = (element: Element | null): string => (element instanceof HTMLInputElement ? `${element.name} ${element.value}` : ((element as HTMLElement | null)?.dataset["key"] ?? element?.getAttribute("aria-label") ?? element?.textContent ?? ""));
    const on = this.#below.contains(document.activeElement) ? nameOf(document.activeElement) : undefined;
    this.#below.replaceChildren(...shown);
    if (on === undefined) return;
    const same = [...this.#below.querySelectorAll<HTMLElement>("button, input, select")].find((each) => nameOf(each) === on);
    (same ?? this.#buttons.get(this.#focused))?.focus({ preventScroll: true });
  }

  #say(words: string, className = "go-say"): HTMLElement {
    this.#said.className = className;
    this.#said.textContent = words;
    return this.#said;
  }

  /** A point pressed, or chosen by keyboard: a stone goes there, or the group that stands there shows its liberties. */
  #press(p: string): void {
    this.#focused = p;
    clearTimeout(this.#pace);
    const now = this.#now;
    if (current(now).has(p)) {
      // How many liberties a group has may be what is asked.
      if (this.#shown.graded || this.#shown.answer) return;
      const { chain, liberties } = group(now.size, current(now), p);
      this.#chain = this.#chain?.stones.includes(p) ? undefined : { stones: [...chain], liberties: [...liberties] };
      this.#show();
      if (this.#chain) this.#say(`This group of ${chain.size === 1 ? "one stone" : `${chain.size} stones`} has ${liberties.size === 1 ? "one liberty" : `${liberties.size} liberties`}: ${[...liberties].join(", ")}.`);
      return;
    }
    if (this.#hand) this.#move(p);
  }

  #move(p: string): void {
    clearTimeout(this.#pace);
    const isOnBoard = this.#points.contains(document.activeElement);
    let next: Game;
    try {
      next = play(this.#now, p);
    } catch (error) {
      this.#say((error as Error).message);
      return;
    }
    this.#chain = undefined;
    if (this.#shown.answer) {
      this.#own = { from: this.#step, game: next };
      openmente.give(p);
    } else if (this.#question && !this.#own && !this.#match && !this.#offered) {
      this.#own = { from: this.#step, game: next };
      void this.#judge(p);
    } else {
      if (this.#offered) this.#begin();
      if (this.#match) {
        this.#match.game = next;
        this.#keep();
        this.#goesOn();
        this.#show();
      } else this.#own = { from: this.#own?.from ?? this.#step, game: next };
    }
    this.#show();
    if (isOnBoard) this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  /** What the learner's answer to a question in a text comes to. It counts for nothing. */
  async #judge(p: string): Promise<void> {
    const question = this.#question!;
    const asked = ++this.#asked;
    this.#judged = undefined;
    const answer = await openmente.ask({ lesson: this.#shown.block, move: p }).catch((error: Error) => error);
    if (asked !== this.#asked) return;
    if (answer instanceof Error) this.#judged = { isRight: false, words: answer.message };
    else if (answer === null) this.#judged = { isRight: false, words: `${p} can't be judged clearly. Try another, or explore it.` };
    else if (answer === true) this.#judged = { isRight: true, words: { capture: "Right: the group has no liberty left.", escape: "Right: the group has room again.", best: "Right: KataGo finds nothing better." }[question.kind] };
    else this.#judged = { isRight: false, words: question.kind === "best" ? `Not ${p}: KataGo finds something better.` : `Not ${p}. ${promptFor(question)}` };
    this.#show();
  }

  // The figure of a text

  #goOn(): void {
    clearTimeout(this.#pace);
    this.#pace = setTimeout(() => {
      if (this.#step >= this.#original.moves.length || this.#own || this.#match || this.#offered || this.#review) return;
      this.#step++;
      this.#show();
      this.#goOn();
    }, PACE);
  }

  #turnFigure(step: number): void {
    clearTimeout(this.#pace);
    this.#chain = undefined;
    this.#step = step;
    this.#show();
  }

  /** Back to the figure as the text has it. */
  #return(): void {
    clearTimeout(this.#pace);
    this.#asked++;
    this.#own = undefined;
    this.#match = undefined;
    this.#offered = undefined;
    this.#review = undefined;
    this.#judged = undefined;
    this.#explores = false;
    this.#chain = undefined;
    this.#show();
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
  }

  // Games

  /** Offers a game: from `start`, or a new one with its board to choose. */
  #offer(start: Game | undefined, focus: boolean): void {
    clearTimeout(this.#pace);
    this.#chain = undefined;
    if (this.#review) this.#review.isPlaying = false;
    this.#offered = { start, side: this.#match?.match.side ?? this.#review?.match.side ?? (start ? turn(start) : "black"), size: start?.size ?? this.#size, stones: 0 };
    this.#show();
    if (focus) this.#below.querySelector<HTMLElement>("input:checked")?.focus({ preventScroll: true });
  }

  #tellOffer(): void {
    const offered = this.#offered!;
    const { start, side, size, stones } = offered;
    const again = (change: () => void) => () => {
      change();
      this.#show();
    };
    const rows: HTMLElement[] = [choices("go-side", "You play", [["black", "Black"], ["white", "White"]], side, (value) => again(() => (offered.side = value))())];
    if (!start) {
      rows.push(choices("go-size", "Board", SIZES, String(size) as "9", (value) => again(() => {
        this.#size = offered.size = Number(value);
        offered.stones = Math.min(offered.stones, mostHeadStart(offered.size));
      })()));
      if (side === "black") {
        const row = made("div", "go-row");
        const label = made("label", "", "Head start");
        const picked = made("select");
        picked.id = label.htmlFor = "go-stones";
        picked.dataset["key"] = "stones";
        for (let n = 0; n <= mostHeadStart(size); n++) picked.add(new Option(n === 0 ? "None" : n === 1 ? "White gets no extra points" : `${n} stones`, String(n), false, n === stones));
        picked.addEventListener("change", again(() => (offered.stones = Number(picked.value))));
        row.append(label, picked);
        rows.push(row);
      }
    }
    const rank = made("div", "go-level");
    const label = made("label", "", "KataGo plays like");
    const slider = made("input");
    const said = made("output", "", rankInWords(this.#rank));
    Object.assign(slider, { type: "range", id: "go-rank", name: "go-rank", min: "0", max: String(RANKS.length - 1), step: "1", value: String(RANKS.indexOf(this.#rank)) });
    label.htmlFor = "go-rank";
    slider.dataset["key"] = "rank";
    slider.setAttribute("aria-valuetext", rankInWords(this.#rank));
    const tell = (): void => {
      this.#rank = RANKS[Number(slider.value)]!;
      said.textContent = rankInWords(this.#rank);
      slider.setAttribute("aria-valuetext", said.textContent);
    };
    slider.addEventListener("input", tell);
    // Dragged, it stops at every rank; one rank alone is easier pressed. (Its value stays within its ends by itself.)
    const by = (name: "minus" | "plus", step: number): HTMLElement => icon(name, step < 0 ? "One rank weaker" : "One rank stronger", () => {
      slider.value = String(Number(slider.value) + step);
      tell();
    });
    const [head, row] = [made("div"), made("div", "go-bar")];
    head.append(label, said);
    row.append(by("minus", -1), slider, by("plus", 1));
    rank.append(head, row);
    rows.push(rank);
    const now = this.#match ?? this.#left;
    if (now && !now.match.end && isGame(now)) rows.push(made("p", "go-hint", `The game you are in is kept, in Your games${this.#isStarted ? " below" : " under Play Go"}.`));
    const go = button("Start the game", () => {
      this.#begin();
      this.#show();
      this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
      this.#goesOn();
    });
    go.className = "go-start";
    const cancel = button("Cancel", () => {
      this.#offered = undefined;
      this.#show();
    });
    this.#fill(...rows, bar([go, ...(this.#isStarted && !this.#match && !this.#review ? [] : [cancel])]));
  }

  #begin(): void {
    const { side } = this.#offered!;
    const game = { ...this.#now, mark: [] };
    this.#offered = undefined;
    this.#own = undefined;
    this.#put({ game, match: { id: newId(), side, rank: this.#rank, from: game.moves.length, help: { asked: 0, back: 0 } } });
    this.#keep();
  }

  /** Puts a game on the board. */
  #put({ game, match }: Played): void {
    clearTimeout(this.#pace);
    this.#asked++;
    this.#left = undefined;
    this.#offered = undefined;
    this.#review = undefined;
    this.#judged = undefined;
    this.#chain = undefined;
    this.#isGivingUp = false;
    this.#rank = match.rank;
    this.#match = { game, match: { ...match, help: { ...match.help } }, thinking: false, trouble: "", count: undefined, isUnsure: false };
    this.#show();
  }

  /** What comes next in a game: KataGo's move, the count once both have passed, or the learner's own. */
  #goesOn(): void {
    const match = this.#match!;
    if (match.match.end) return;
    const { game } = match;
    const isOver = ended(game);
    if (!isOver && turn(game) === match.match.side) return;
    const asked = ++this.#asked;
    match.thinking = true;
    match.trouble = "";
    match.count = undefined;
    this.#show();
    const { setup, moves } = pack(game, match.match);
    const ask = () => openmente.ask({ setup, moves, ...(isOver ? { count: true } : { rank: match.match.rank }) }).then((answer) => {
      if (answer === null) throw new Error("KataGo didn't answer, or isn't there for this kind of computer.");
      return answer;
    });
    // Once more by itself: the first time after it was added, the system looks the program over before it lets it start.
    ask().catch(() => new Promise((again) => setTimeout(again, 400)).then(() => (asked === this.#asked ? ask() : undefined))).then((answer) => {
      if (asked !== this.#asked) return;
      match.thinking = false;
      if (isOver) {
        const dead = (answer as unknown[]).filter((p): p is string => typeof p === "string");
        match.isUnsure = false;
        match.count = { how: "count", ...score(game, dead), dead };
      } else {
        match.game = play(game, answer as string);
        this.#chain = undefined;
        this.#keep();
        if (ended(match.game)) return this.#goesOn();
      }
      this.#show();
    }).catch((error: Error) => {
      if (asked !== this.#asked) return;
      match.thinking = false;
      // A game can be counted without it, if less well.
      if (isOver) Object.assign(match, { isUnsure: true, count: { how: "count", ...score(game), dead: [] } });
      else match.trouble = error.message;
      this.#show();
    });
  }

  #end(end: End): void {
    this.#asked++;
    const match = this.#match!;
    match.match.end = end;
    match.thinking = false;
    this.#isGivingUp = false;
    this.#keep();
    this.#show();
  }

  /** The stones aren't agreed on: both go on from before they passed. */
  #playOn(): void {
    const match = this.#match!;
    // A count under way is of a game that goes on now.
    this.#asked++;
    match.thinking = false;
    match.count = undefined;
    match.game = at(match.game, match.game.moves.length - 2);
    // The first of them may have been the figure's own, from before the game began.
    match.match.from = Math.min(match.match.from, match.game.moves.length);
    this.#keep();
    this.#show();
    this.#goesOn();
  }

  /** Back to the learner's last choice: their move is undone, and the answer to it. */
  #takeBack(): void {
    const match = this.#match!;
    const before = undo(match.game, match.match);
    if (!before) return;
    // What is over stays as it was: this goes on as a game of its own.
    if (match.match.end) {
      match.match.id = newId();
      delete match.match.end;
    }
    this.#asked++;
    match.match.help.back++;
    Object.assign(match, { game: before, thinking: false, trouble: "", count: undefined });
    this.#isGivingUp = false;
    this.#chain = undefined;
    this.#keep();
    this.#show();
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
    this.#goesOn();
  }

  #keep(): void {
    const { game, match } = this.#match!;
    this.#record({ game, match });
    openmente.keep(pack(game, match), this.#inWords(game, match));
  }

  /** The game for the tutor, who can't see it. The position stands last: it is what the plugin works its facts out for. */
  #inWords(game: Game, match: Match, looking = ""): string {
    const { side, rank, end } = match;
    const taken = captured(game);
    const state = end && !looking ? `It is over. ${resultOf(match).replace(/\bYou\b/, "The learner")}` : ended(game) ? "Both have passed." : `${turn(game) === side ? "The learner" : "KataGo"} is to play.`;
    const words = `${looking || `The learner plays ${NAMES[side]} against KataGo, which plays like ${rankInWords(rank)}.`} ${game.size}×${game.size}, move ${game.moves.length}. Black has taken ${taken.black}, White ${taken.white}. ${state} The position now: `;
    const told = (block: string): string => `Go[${block.replaceAll("\n", "|")}]`;
    const whole = told(blockOf({ ...game, mark: [] }));
    return words + (words.length + whole.length <= MOST_WORDS ? whole : told(positionBlock(game)));
  }

  /** Keeps a game for good, once both have moved. One that is over is never changed. */
  #record({ game, match }: Played): void {
    const known = this.#games.find((each) => each.match.id === match.id);
    if (known?.match.end || (!known && !isGame({ game, match }))) return;
    const saved = pack(game, match);
    if (known && JSON.stringify(known.saved) === JSON.stringify(saved)) return;
    openmente.record(match.id, saved);
    this.#games = [{ ...glance(structuredClone(saved))!, at: new Date().toISOString() }, ...this.#games.filter((each) => each !== known)];
  }

  /** The games there are. What was played here meanwhile is newer than what the answer says of it. */
  async #readGames(): Promise<void> {
    const before = new Set(this.#games);
    try {
      const found = await openmente.records();
      const here = this.#games.filter((each) => !before.has(each) || !found.some(({ id }) => id === each.match.id));
      const known = new Set(here.map(({ match }) => match.id));
      this.#games = [...here, ...found.flatMap(({ id, at: when, data }) => {
        const read = known.has(id) ? undefined : glance(data);
        return read ? [{ ...read, at: when }] : [];
      })];
      this.#couldNotRead = false;
    } catch {
      this.#couldNotRead = true;
    }
    this.#tellGames();
  }

  /** A game as it stands now: it may have gone on, or ended, on another board. */
  #newest(played: Played): Played {
    const known = this.#games.find(({ match }) => match.id === played.match.id);
    const goesOn = known && !known.match.end && played.game.moves.length > known.moves.length && known.moves.every((p, n) => p === played.game.moves[n]);
    return (known && !goesOn ? unpack(known.saved) : undefined) ?? played;
  }

  /** Plays a listed game out, to put it on the board. */
  #open(listed: Listed, act: (played: Played) => void): void {
    const played = unpack(listed.saved);
    if (played) act(played);
    else this.#say("That game is kept, but can't be read.");
  }

  async #resume(played: Played): Promise<void> {
    const asked = ++this.#asked;
    await this.#readGames();
    if (asked !== this.#asked) return;
    const newest = this.#newest(played);
    if (newest.match.end) return this.#watch(newest, 0, false);
    this.#put(newest);
    this.#keep();
    this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
    this.#goesOn();
  }

  /** The tutor answered with this board open: the game had help. */
  #wasHelped(): void {
    const id = this.#waiting;
    this.#waiting = "";
    if (!id || this.#match?.match.id !== id || this.#match.match.end) return;
    this.#match.match.help.asked++;
    this.#keep();
    this.#tellGames();
  }

  // Looking back at a game

  #watch({ game, match }: Played, from: number, isPlaying: boolean, keep = true): void {
    this.#asked++;
    this.#match = undefined;
    this.#offered = undefined;
    this.#left = undefined;
    this.#rank = match.rank;
    this.#review = { game, match, at: 0, isPlaying };
    this.#turnTo(from, false, keep);
  }

  #turnTo(step: number, byHand = true, keep = true): void {
    const review = this.#review!;
    clearTimeout(this.#pace);
    this.#chain = undefined;
    review.at = Math.min(review.game.moves.length, Math.max(0, step));
    if (byHand || review.at === review.game.moves.length) review.isPlaying = false;
    if (keep) openmente.keep({ ...pack(review.game, review.match), at: review.at } satisfies Kept, this.#inWords(at(review.game, review.at), review.match, `The learner is looking back at a game they played as ${NAMES[review.match.side]} against KataGo (${review.match.rank}). ${resultOf(review.match).replace(/\bYou\b/, "The learner")} They are at move ${review.at} of ${review.game.moves.length}.`));
    if (review.isPlaying) this.#pace = setTimeout(() => this.#turnTo(review.at + 1, false), PACE);
    this.#show();
  }

  // What stands under the board

  #tell(): void {
    this.#seek.hidden = !this.#review || this.#offered !== undefined;
    if (this.#shown.answer) return this.#tellGiven(this.#shown.answer.isOpen);
    if (this.#shown.graded) return this.#tellFigure([]);
    if (this.#offered) return this.#tellOffer();
    if (this.#review) return this.#tellReview();
    if (this.#match) return this.#tellMatch();
    if (this.#isJudging) return this.#tellJudged();
    const now = this.#now;
    const from = ended(now) ? [] : [button("Play from here", () => this.#offer({ ...now, mark: [] }, true))];
    const playing = this.#left ? [button("Resume", () => void this.#resume(this.#left!)), ...from] : from;
    if (!this.#own) return this.#tellFigure(playing);
    const last = now.moves.at(-1)!;
    this.#fill(
      this.#say(`${NAMES[other(turn(now))]} ${moveIn(last)}. ${ended(now) ? "Both have passed." : `${NAMES[turn(now)]} to play.`}`),
      bar([
        icon("undo", "Take back", () => {
          const { from: first, game } = this.#own!;
          this.#chain = undefined;
          if (game.moves.length - 1 <= first) return this.#return();
          this.#own = { from: first, game: at(game, game.moves.length - 1) };
          this.#show();
        }),
        icon("close", "Back to the figure", () => this.#return()),
        ...(ended(now) ? [] : [button("Pass", () => this.#move("PASS"))]),
      ], playing),
    );
  }

  #tellFigure(playing: readonly HTMLElement[]): void {
    const { length } = this.#original.moves;
    const now = this.#now;
    const last = now.moves.at(-1);
    const words = this.#question ? `${promptFor(this.#question)} Answer on the board.`
      : last ? `${NAMES[other(turn(now))]} ${moveIn(last)}.`
      : this.#shown.graded || length > 0 ? `${NAMES[turn(now)]} to play.`
      : `${NAMES[turn(now)]} to play. Put a stone down to try an idea, or press one to see its liberties.`;
    const steps = length === 0 || this.#question ? [] : [
      icon("back", "Back", () => this.#turnFigure(this.#step - 1), this.#step === 0),
      made("span", "count", `${this.#step} / ${length}`),
      this.#step < length ? icon("next", "Next", () => this.#turnFigure(this.#step + 1)) : icon("again", "Show again", () => {
        this.#turnFigure(0);
        this.#goOn();
      }),
    ];
    const row = this.#question ? [] : playing;
    this.#fill(this.#say(words), ...(steps.length + row.length ? [bar(steps, row)] : []));
  }

  #tellJudged(): void {
    if (!this.#judged) {
      this.#fill(this.#say("Looking at your move…"), bar([icon("undo", "Take back", () => this.#return())]));
      return;
    }
    const { isRight, words } = this.#judged;
    const explore = button("Explore from here", () => {
      this.#judged = undefined;
      this.#explores = true;
      this.#show();
    });
    this.#fill(this.#say(words, isRight ? "go-right" : "go-wrong"), bar([isRight ? icon("again", "Back to the question", () => this.#return()) : button("Try again", () => this.#return())], [explore]));
  }

  /** Under a problem that counts: the point given, and never what it is worth. */
  #tellGiven(isOpen: boolean): void {
    const given = this.#own?.game.moves.at(-1);
    const back = icon("undo", "Take back", () => {
      this.#own = undefined;
      this.#show();
      this.#buttons.get(this.#focused)?.focus({ preventScroll: true });
      openmente.give("");
    }, !given);
    this.#fill(this.#say(given ? `Your answer: ${given}` : isOpen ? "Put your stone on the board." : ""), ...(isOpen ? [bar([back])] : []));
  }

  #tellMatch(): void {
    const { game, match, thinking, trouble, count, isUnsure } = this.#match!;
    const last = game.moves.at(-1);
    const taken = captured(game);
    const leave = (): void => {
      this.#left = match.end || !isGame({ game, match }) ? undefined : { game, match };
      this.#return();
    };
    const rank = made("span", "count", match.rank);
    rank.title = `KataGo plays like ${rankInWords(match.rank)}: chosen when the game began. A new game can have another.`;
    const right = [...(this.#isStarted ? [] : [icon("close", "Back to the figure", leave)]), rank];
    const prisoners = made("p", "go-hint", `Taken: Black ${taken.black}, White ${taken.white}. ${game.komi} points to White${game.handicap ? "" : " for going second"}.`);
    if (this.#isGivingUp && !match.end) {
      this.#fill(this.#say("Resign? The game then counts as lost.", "go-state"), bar([button("Resign", () => this.#end({ how: "resigned" })), button("Keep playing", () => {
        this.#isGivingUp = false;
        this.#show();
      })]));
      // Not on the button of the same name: a key held down would give the game up.
      [...this.#below.querySelectorAll("button")].at(-1)?.focus({ preventScroll: true });
      return;
    }
    const back = undo(game, match) ? [button("Take back", () => this.#takeBack())] : [];
    if (count && !match.end) {
      const lost = count.dead.length ? ` The stones marked are dead, and come off.` : "";
      this.#fill(
        this.#say(`Both have passed. ${resultOf({ ...match, end: count })}`, "go-state"),
        made("p", "go-hint", isUnsure ? "KataGo couldn't say which stones are dead, so all count as alive. If some are dead, play on and take them." : `KataGo counted the stones and the points around them.${lost} If you don't agree, play on.`),
        bar([button("Accept the count", () => this.#end(count)), button("Play on", () => this.#playOn()), ...(isUnsure ? [button("Count again", () => this.#goesOn())] : [])], right),
      );
      return;
    }
    const isMine = !match.end && !thinking && !trouble && turn(game) === match.side;
    const words = match.end ? resultOf(match) : trouble || (thinking ? (ended(game) ? "Counting…" : "KataGo is thinking…") : `${last && game.moves.length > match.from ? `KataGo ${moveIn(last)}. ` : ""}Your move.`);
    const newer = (): void => this.#offer(this.#isStarted ? undefined : { ...at(game, match.from), mark: [] }, true);
    const isBegun = game.moves.slice(match.from).length > 1;
    this.#fill(
      this.#say(words, "go-state"),
      prisoners,
      bar([
        ...(trouble ? [button("Try again", () => this.#goesOn())] : []),
        ...(isMine ? [button("Pass", () => this.#move("PASS"))] : []),
        ...back,
        button(match.end ? "Play again" : "New game", newer),
        ...(match.end ? [button("Replay", () => this.#watch({ game, match }, 0, true))] : isBegun ? [button("Resign", () => {
          this.#isGivingUp = true;
          this.#show();
        })] : []),
      ], right),
    );
  }

  #tellReview(): void {
    const { game, match, at: step, isPlaying } = this.#review!;
    const { length } = game.moves;
    this.#seek.max = String(length);
    this.#seek.value = String(step);
    this.#seek.setAttribute("aria-valuetext", `${step} of ${length}`);
    const isLast = step === length;
    const mover = step === 0 ? undefined : other(turn(at(game, step)));
    const words = step === 0 ? "The start of the game." : `Move ${step}: ${mover === match.side ? "you" : "KataGo"} ${moveIn(game.moves[step - 1]!)}.${isLast ? ` ${resultOf(match)}` : ""}`;
    const run = isPlaying ? icon("pause", "Pause", () => this.#turnTo(step)) : icon("play", isLast ? "Play it again" : "Play it on", () => {
      this.#review!.isPlaying = true;
      this.#turnTo(isLast ? 0 : step + 1, false);
    });
    const now = at(game, step);
    const goOn = isLast && !match.end ? [button("Resume", () => void this.#resume({ game, match }))] : ended(now) ? [] : [button("Play from here", () => this.#offer({ ...now, mark: [] }, true))];
    const close = icon("close", "Close this game", () => {
      this.#review = undefined;
      if (!this.#isStarted) {
        if (!match.end) this.#left = { game, match };
        return this.#return();
      }
      openmente.keep({ rank: this.#rank, size: this.#size }, "");
      this.#offer(undefined, true);
    });
    this.#fill(this.#say(words, "go-state"), bar([
      icon("first", "To the start", () => this.#turnTo(0), step === 0), icon("back", "Back", () => this.#turnTo(step - 1), step === 0), run,
      icon("next", "Next", () => this.#turnTo(step + 1), isLast), icon("last", "To the end", () => this.#turnTo(length), isLast), made("span", "count", `${step} / ${length}`),
    ], [...goOn, close]));
  }

  /** Every game, under the board that is there to play on: to play back, go on with, or remove. */
  #tellGames(): void {
    if (!this.#isStarted) return;
    if (this.#couldNotRead) {
      this.#list.replaceChildren(made("h2", "", "Your games"), made("p", "go-hint", "Your games are kept, but couldn't be read just now."), bar([button("Try again", () => void this.#readGames())]));
      return;
    }
    if (this.#games.length === 0) return this.#list.replaceChildren();
    const nameOf = (element: Element | null): string => element?.getAttribute("aria-label") ?? element?.textContent ?? "";
    const was = this.#list.contains(document.activeElement) ? nameOf(document.activeElement) : undefined;
    const scrolled = this.#list.querySelector("ul")?.scrollTop ?? 0;
    const on = this.#match?.match.id ?? this.#review?.match.id;
    const rows = made("ul");
    for (const listed of this.#showsAll ? this.#games : this.#games.slice(0, LISTED)) {
      const { size, handicap, moves, match, at: when } = listed;
      const won = winner(match);
      const result = !match.end ? "Not finished" : won === "nobody" ? "Draw" : won === match.side ? "You won" : "You lost";
      const by = match.end?.how === "count" && won !== "nobody" ? ` by ${Math.abs(match.end.black - match.end.white)}` : "";
      const day = new Date(when).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const what = made("div");
      const says = `${result}${by} against ${match.rank}, ${day}`;
      what.append(made("strong", won === match.side ? "won" : match.end && won !== "nobody" ? "lost" : "", `${result}${by}`), ` against ${match.rank}${match.id === on ? " (on the board)" : ""}`,
        made("small", "", [`${size}×${size}, ${moves.length} moves as ${NAMES[match.side]}`, day, handicap ? `${handicap} stones ahead` : "", helpOf(match)].filter(Boolean).join(" · ")));
      const ask = (id: string) => () => {
        this.#removing = id;
        this.#tellGames();
      };
      const acts = this.#removing === match.id
        ? [button("Remove it", () => {
          this.#removing = "";
          this.#games = this.#games.filter((each) => each !== listed);
          openmente.record(match.id, null);
          this.#tellGames();
        }), button("Keep it", ask(""))]
        : [...(match.end || match.id === on ? [] : [button("Resume", () => this.#open(listed, (played) => void this.#resume(played)))]), icon("play", `Replay: ${says}`, () => this.#open(listed, (played) => this.#watch(played, 0, true))), ...(match.id === on ? [] : [icon("remove", `Remove: ${says}`, ask(match.id))])];
      const row = made("li");
      row.append(what, bar(acts));
      rows.append(row);
    }
    const more = this.#games.length > LISTED ? [bar([button(this.#showsAll ? "Show fewer" : `Show all ${this.#games.length}`, () => {
      this.#showsAll = !this.#showsAll;
      this.#tellGames();
    })])] : [];
    this.#list.replaceChildren(made("h2", "", "Your games"), rows, ...more);
    rows.scrollTop = scrolled;
    if (was === undefined) return;
    const buttons = [...this.#list.querySelectorAll<HTMLElement>("button")];
    (buttons.find((each) => nameOf(each) === (this.#removing ? "Keep it" : was)) ?? buttons[0])?.focus({ preventScroll: true });
  }

  #key(event: KeyboardEvent): void {
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!way) return;
    event.preventDefault();
    const next = this.#buttons.get(`${columns[columns.indexOf(this.#focused[0]!) + way[0]!]}${Number(this.#focused.slice(1)) + way[1]!}`);
    if (!next) return;
    this.#buttons.get(this.#focused)!.tabIndex = -1;
    this.#focused = next.dataset["point"]!;
    next.tabIndex = 0;
    next.focus();
  }
}

/**
 * A board in a reply that is about the very position the learner has in front of them: what it marks is marked on their board,
 * and it says so. Which of the two it is, this or a board of its own, is settled once, and then only the learner changes it.
 */
class Talk {
  readonly #own: readonly HTMLElement[];
  readonly #at: string;
  readonly #marks: string[];
  readonly #begin: () => void;
  readonly #live = new Map<string, string>();
  readonly #talk = made("div", "go-talk");
  readonly #where = made("p", "go-hint");
  #isSettled = false;

  /** `begin`: what the board does once it is shown itself. */
  constructor(whole: HTMLElement, own: readonly HTMLElement[], game: Game, begin: () => void) {
    this.#begin = begin;
    this.#own = own;
    this.#at = standingOf(game);
    this.#marks = game.mark;
    this.#talk.hidden = true;
    for (const element of own) element.hidden = true;
    this.#talk.append(this.#where, bar([button("Show again", () => this.#point()), button("Show board", () => this.#unfold())]));
    whole.append(this.#talk);
    openmente.onTold((told) => {
      if (told === null) {
        this.#live.clear();
        openmente.tell({ who: true });
      } else if ("live" in told) this.#live.set(told.by, told.live);
      this.#look();
    });
    openmente.tell({ who: true });
    // Time for an answer, before it is taken that there is none.
    setTimeout(() => this.#isSettled || this.#unfold(), 300);
  }

  get #isLive(): boolean {
    return [...this.#live.values()].includes(this.#at);
  }

  #look(): void {
    if (!this.#isSettled && this.#isLive) {
      this.#isSettled = true;
      this.#talk.hidden = false;
      this.#point();
    }
    this.#where.textContent = this.#isLive ? `Shown on your board: ${this.#marks.join(", ")}.` : `Not on your board now: ${this.#marks.join(", ")}.`;
  }

  #point(): void {
    openmente.tell({ show: this.#marks, at: this.#at });
  }

  #unfold(): void {
    this.#isSettled = true;
    this.#talk.remove();
    for (const element of this.#own) element.hidden = false;
    this.#begin();
  }
}

openmente.onShow((root, shown) => void new GoBoard(root, shown));
