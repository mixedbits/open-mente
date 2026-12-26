import { replay } from "@openmente/simulation-sdk";
import { controlStyles, timeline } from "@openmente/simulation-sdk/controls";
import { knowsMore, lately, spotOf, told } from "./coach.ts";
import { BETS, decksIn } from "./levels.ts";
import type { practice, Session } from "./practice.ts";
import { actions, describe, isNatural, net, total, type Frame } from "./rules.ts";
import { STYLE } from "./style.ts";
import { cardsOnly, draw, table, visibleBlock, type Table } from "./table.ts";
import { levelGuide, made, strategyChart, worthBars } from "./visuals.ts";

type Reply = ReturnType<typeof practice>;
interface Kept {
  index?: number;
  game?: Session;
  /** The hand left for the lesson: only what the learner has learned is still of use. */
  past?: Session;
  quiz?: boolean;
}
interface Shown {
  block: string;
  dark: boolean;
  graded: boolean;
  started?: boolean;
  answer?: { given: string | null; isOpen: boolean } | null;
  kept: unknown;
  latest: unknown;
}
declare const openmente: {
  give(text: string): void;
  ask(data: unknown): Promise<unknown>;
  keep(state: unknown, words: string): void;
  onShow(fn: (root: HTMLElement, shown: Shown) => void): void;
  enlarge?(ended: (() => void) | null): void;
  onTutor?(hear: (what: string) => void): void;
};

const MOVES = ["hit", "stand", "double", "split", "surrender"];
const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const against = (card: string) => (card[0] === "A" ? "an ace" : card[0] === "8" ? "an 8" : "TJQK".includes(card[0]!) ? "a ten" : "a " + card[0]);

function button(text: string, act: () => void, className = ""): HTMLButtonElement {
  const element = made("button", className, text);
  element.type = "button";
  element.addEventListener("click", act);
  // A key held down is one press: the button that comes next in its place isn't pressed too.
  element.addEventListener("keydown", (event) => event.repeat && ["Enter", " "].includes(event.key) && event.preventDefault());
  return element;
}
function toggle(text: string, isOn: boolean, says: string, act: () => void): HTMLButtonElement {
  const element = button(text, act);
  element.setAttribute("aria-pressed", String(isOn));
  element.title = says;
  return element;
}
/** A button that opens something. */
function opens(text: string, says: string, act: () => void): HTMLButtonElement {
  return Object.assign(button(text, act), { title: says, ariaHasPopup: "dialog" });
}

/** The parts of a drawn table that show: what a step hides stays in the drawing. */
const parts = (board: HTMLElement) => [...board.querySelectorAll<SVGGElement>("g[data-k]:not([display])")];
/** Deals in the cards that weren't on the table before, one after another, and says what comes of them once they lie. Gives how long that takes. */
function deal(board: HTMLElement, before: Set<string>): string {
  // A bet is there with the hand: only what the cards bring about waits for them.
  const added = parts(board).filter((part) => !before.has(part.dataset["k"]!) && !part.dataset["k"]!.includes("bet"));
  // Not the card that lies face down.
  const isCard = (part: SVGGElement) => /^(d\d|\w+card\d+)x./.test(part.dataset["k"]!);
  const cards = added.filter(isCard);
  cards.forEach((card, i) => card.style.setProperty("--wait", `${i * 160}ms`));
  const wait = `${cards.length * 160}ms`;
  for (const part of added) {
    part.classList.add(isCard(part) ? "dealt" : "told");
    if (!isCard(part)) part.style.setProperty("--wait", wait);
  }
  return cards.length ? wait : "";
}

/** What stands under a table: what is said, what can be done, and what is set. */
class Below {
  readonly said = made("div", "bj-said");
  /** Whose move it is, or how the hand ended, in play. */
  readonly state = made("div", "bj-state");
  readonly bar = made("div", "bj-bar");
  readonly settings = made("div", "bj-bar quiet");
  readonly #root = made("div", "bj-below");

  #takesFocus: boolean;
  readonly #isPlay: boolean;

  /** `takesFocus`: it stands in the place of one the keyboard was on. `isPlay`: what can be done comes first, right under the hand. */
  constructor(whole: HTMLElement, takesFocus = false, isPlay = false) {
    this.#takesFocus = takesFocus;
    this.#isPlay = isPlay;
    this.said.setAttribute("aria-live", "polite");
    this.state.setAttribute("aria-live", "polite");
    this.#root.classList.toggle("play", isPlay);
    this.#root.append(...(isPlay ? [this.state, this.bar, this.said] : [this.said, this.bar]), this.settings);
    whole.append(this.#root);
  }
  /** Buttons are made anew at each step: the keyboard stays on the one it was on, or goes to the first. */
  redraw(change: () => void): void {
    const active = document.activeElement;
    const was = active instanceof HTMLElement && this.#root.contains(active) ? active : null;
    change();
    if (!(was && !this.#root.contains(was)) && !this.#takesFocus) return;
    const buttons = [...this.#root.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
    const same = was && buttons.find((b) => b.textContent === was.textContent || (b.title !== "" && b.title === was.title));
    (same ?? buttons[0])?.focus({ preventScroll: this.#takesFocus && !this.#isPlay });
    this.#takesFocus = false;
  }
  act(...elements: HTMLElement[]): void {
    this.redraw(() => this.bar.replaceChildren(...elements));
  }
}

/** A table that asks. In a graded one what is given goes to the app and nothing is said of it. */
function asks(below: Below, t: Table, shown: Shown): void {
  const { question } = t;
  below.settings.hidden = true;
  below.said.classList.add("short");
  if (!question || (shown.graded && !shown.answer)) return;
  const say = (text: string) => below.said.replaceChildren(made("p", "", text));
  const isOpen = shown.answer ? shown.answer.isOpen : true;
  const check = async (given: string): Promise<void> => {
    const controls = [...below.bar.querySelectorAll<HTMLInputElement | HTMLButtonElement>("button, input")];
    const active = document.activeElement as HTMLElement | null;
    for (const control of controls) control.disabled = true;
    try {
      const result = (await openmente.ask({ question: shown.block, given })) as { score: number; feedback: string } | null;
      say(!result ? "Enter a number." : result.score ? "Right. " + result.feedback : "Not that. Try again.");
    } catch (error) {
      say((error as Error).message);
    } finally {
      for (const control of controls) control.disabled = false;
      active?.focus();
    }
  };
  if (question === "action") {
    say(shown.answer ? "" : "Which move is basic strategy? The dealer has looked and has no blackjack, and stands on soft 17.");
    let given = shown.answer?.given ?? "";
    const draw = () =>
      below.act(...actions(t.frames.at(-1)!).map((move) => {
        const choice = shown.answer ? toggle(capital(move), move === given, "", () => {
          given = move;
          openmente.give(move);
          draw();
        }) : button(capital(move), () => void check(move));
        choice.disabled = !isOpen;
        return choice;
      }));
    draw();
    return;
  }
  const label = question === "count" ? "Hi-Lo from zero" : "Player total";
  const input = made("input");
  Object.assign(input, { maxLength: 4, inputMode: question === "count" ? "text" : "numeric", value: shown.answer?.given ?? "", disabled: !isOpen });
  input.setAttribute("aria-label", label);
  if (!shown.answer) say(label + "?");
  if (shown.answer) {
    input.addEventListener("input", () => openmente.give(input.value));
    below.act(made("span", "", label), input);
  } else {
    input.addEventListener("keydown", (e) => e.key === "Enter" && void check(input.value));
    below.act(input, button("Check", () => void check(input.value)));
  }
}

type KeepHand = (game: Session, quiz: boolean, words: string) => void;
/** A hand played: every decision is judged as it is made, by the plugin's own code. */
class Practice {
  readonly #board: HTMLElement;
  readonly #below: Below;
  readonly #shown: Shown;
  /** Back to the lesson's hand, for a table that was opened from one, with what goes on from here. */
  readonly #leave: ((game: Session) => void) | undefined;
  readonly #keep: KeepHand;
  #reply: Reply | undefined;
  #quiz: boolean;
  /** The learner has said what the count is, for this hand. */
  #isCounted = false;
  #counted = "";
  #isBusy = false;
  #isAsked = false;
  /** When Reset was pressed once: it asks before the score is gone. */
  #resetting: number | undefined;
  /** The decision last made, and the move. */
  #last: { frame: Frame; action: string } | undefined;

  constructor(board: HTMLElement, below: Below, shown: Shown, quiz: boolean, keep: KeepHand, leave?: (game: Session) => void) {
    this.#board = board;
    this.#below = below;
    this.#shown = shown;
    this.#quiz = quiz;
    this.#keep = keep;
    this.#leave = leave;
  }

  /** The tutor was asked with this hand open: what is decided next isn't the learner's alone. */
  helped(): void {
    this.#isAsked = true;
  }

  async send(action: string, more: { block?: string; state?: Session; from?: Session | undefined; value?: number | string | undefined } = {}): Promise<void> {
    if (this.#isBusy) return;
    this.#isBusy = true;
    const isMove = MOVES.includes(action);
    const decision = isMove && this.#reply ? table(this.#reply.game.block).frames.at(-1)! : undefined;
    try {
      const reply = (await openmente.ask({ action, ...(this.#reply ? { state: this.#reply.game } : {}), ...(isMove && this.#isAsked ? { asked: true } : {}), ...more })) as Reply | null;
      if (!reply) throw new Error("This hand can't be read any more.");
      if (isMove || action === "next" || action === "reset") this.#isAsked = false;
      if (decision) this.#last = { frame: decision, action };
      this.#resetting = undefined;
      if (action === "next" || action === "drill" || action === "reset") {
        this.#last = undefined;
        this.#isCounted = false;
        this.#counted = "";
      }
      // Changing a setting takes back nothing that was just said.
      const isSetting = action === "bet" || action === "decks" || action === "hints" || action === "level";
      const { verdict, isRight, worth, betSaid } = this.#reply ?? {};
      this.#reply = isSetting ? { ...reply, ...(verdict ? { verdict, isRight: isRight!, worth: worth! } : {}), ...(betSaid ? { betSaid } : {}) } : reply;
      // There is no asking for what was just said.
      if (reply.isCountTold) this.#isCounted = true;
      // The hand dealt anew isn't shown there: the lesson's takes its place.
      if (action === "reset" && this.#leave) this.#leave(reply.game);
      else this.#show();
    } catch (error) {
      this.#below.said.replaceChildren(made("p", "", (error as Error).message));
      this.#below.act(
        button("Try again", () => void this.send(action, more), "main"),
        ...(this.#reply || action === "resume" ? [button("New shoe", () => {
          const from = this.#reply?.game ?? more.from ?? more.state;
          this.#reply = this.#last = undefined;
          this.#below.settings.replaceChildren();
          void this.send("deal", { from });
        })] : []),
      );
    } finally {
      this.#isBusy = false;
    }
  }

  #show(): void {
    this.#below.redraw(() => this.#draw());
  }

  #draw(): void {
    const { game, hint, running, decks, isNewShoe, verdict, isRight, worth, betSaid } = this.#reply!;
    const t = table(game.block);
    const frame = t.frames.at(-1)!;
    const allowed = actions(frame);
    const isOver = allowed.length === 0;
    const { right, decided } = game.record;
    const before = new Set(parts(this.#board).map((part) => part.dataset["k"]!));
    this.#board.innerHTML = draw(t, t.frames.length - 1, this.#shown.dark, this.#board.clientWidth);
    const state = made("p", isOver ? "result" : "", isOver ? this.#result(frame) : this.#turn(frame));
    const wait = deal(this.#board, before);
    const tally = [decided ? `${right} of ${decided} right` : "", game.won ? `${signed(game.won)} chips` : ""].filter(Boolean).join(" · ");
    // One who counts sees what is left of the shoe, as at a table. In practice the hands before aren't there to be counted.
    if (game.level === "count") state.append(" " + (game.drill ? `Running count ${signed(running)}, ` : "") + decksIn(decks) + ".");
    const score = made("span", "tally", tally);
    if (wait) for (const element of [state, score]) {
      element.classList.add("told");
      element.style.setProperty("--wait", wait);
    }
    this.#below.state.replaceChildren(state, score);
    this.#board.setAttribute("aria-label", describe(frame));

    const said: HTMLElement[] = [];
    if (betSaid) said.push(made("p", "", betSaid));
    if (verdict) said.push(made("p", isRight ? "right" : "wrong", verdict));
    if (verdict && this.#last) said.push(worthBars(worth!, this.#last.frame.hands.find((hand) => !hand.done)!.bet, this.#last.action));
    if (hint) {
      const [move, why] = [hint.slice(0, hint.indexOf(".") + 1), hint.slice(hint.indexOf(".") + 1)];
      const line = made("p", "hint");
      line.append(made("strong", "", "Hint: " + move), why);
      said.push(line);
    }
    if ((this.#quiz || game.level === "count") && isNewShoe && !game.drill && !this.#counted) said.push(made("p", "", "A new shoe: the count starts from zero with this hand."));
    if (this.#counted) said.push(made("p", "", this.#counted));
    this.#below.said.replaceChildren(...said);

    if (!isOver) this.#below.act(...allowed.map((move) => button(capital(move), () => void this.send(move), "move")));
    else if (this.#quiz && !this.#isCounted && !game.drill) this.#below.act(...this.#asksCount(running));
    else this.#below.act(button("Next hand", () => void this.send("next"), "main"));
    this.#settings(game);
    this.#keepHand();
  }

  #keepHand(): void {
    const { game, running, decks } = this.#reply!;
    this.#keep(game, this.#quiz, describe(table(game.block).frames.at(-1)!) + told(game.record) + lately(game.past) + " Blackjack[" + game.block.replaceAll("\n", "|") + "]" + (game.level ? ` Level[${game.level} ${running} ${decks}]` : "") + (game.size ? ` Shoe[${game.size}]` : ""));
  }

  #turn(frame: Frame): string {
    const at = frame.hands.findIndex((h) => !h.done);
    const { value, soft } = total(frame.hands[at]!.cards);
    return `${frame.hands.length > 1 ? `Hand ${at + 1}: your` : "Your"} move, with ${soft ? "soft " : ""}${value} against ${against(frame.dealer[0]!)}.`;
  }

  #result(frame: Frame): string {
    const won = frame.hands.reduce((sum, hand) => sum + net(frame, hand)!, 0);
    const how = won > 0 ? `You win ${won} chips.` : won < 0 ? `You lose ${-won} chips.` : "Nobody wins: your bet comes back.";
    return (isNatural(frame.dealer) ? "The dealer has blackjack. " : "") + how;
  }

  /** Basic strategy, over the table and as large as the app lets it be. */
  #chart(): void {
    const { game } = this.#reply!;
    const frame = table(game.block).frames.at(-1)!;
    const isOver = actions(frame).length === 0;
    if (!isOver) {
      // Kept with the hand, so that it is still help when the figure is shown again.
      game.told = true;
      this.#keepHand();
    }
    const at = isOver ? this.#last?.frame : frame;
    const dialog = made("dialog", "bj-dialog");
    dialog.setAttribute("aria-label", "Basic strategy chart");
    const head = made("div", "bj-bar");
    head.append(made("h2", "", "Basic strategy"), button("Close", () => dialog.close()));
    dialog.append(head, ...(game.level ? [levelGuide(game.level)] : []), strategyChart(at && spotOf(at), Object.keys(game.record.owed)));
    dialog.addEventListener("close", () => {
      openmente.enlarge?.(null);
      dialog.remove();
    });
    this.#board.parentElement!.append(dialog);
    openmente.enlarge?.(() => dialog.close());
    dialog.showModal();
    // An app that can't show it large has it at the top of the figure, which may be above what is in view.
    if (!openmente.enlarge) this.#board.scrollIntoView();
  }

  /** The running count, asked for once a hand and never shown first. */
  #asksCount(running: number): HTMLElement[] {
    const input = made("input");
    Object.assign(input, { maxLength: 4 });
    input.setAttribute("aria-label", "Running count of this shoe");
    const answer = () => {
      const given = Number(input.value.trim().replace("−", "-") || NaN);
      if (!Number.isInteger(given)) return input.focus();
      this.#isCounted = true;
      this.#counted = given === running ? `Right: the running count is ${signed(running)}.` : `The running count is ${signed(running)}, not ${signed(given)}. Low cards 2 to 6 add one; tens and aces take one away.`;
      this.#show();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      // The same press would otherwise go on to the button that comes next.
      e.preventDefault();
      answer();
    });
    return [made("span", "", "Running count?"), input, button("Check", answer, "main"), button("Skip", () => { this.#isCounted = true; this.#show(); })];
  }

  #reset(): HTMLButtonElement {
    const element = button(this.#resetting === undefined ? "Reset" : "Clear score and misses?", () => {
      // The second press of a double-click isn't an answer.
      if (this.#resetting !== undefined) return performance.now() - this.#resetting > 500 ? void this.send("reset") : undefined;
      this.#resetting = performance.now();
      this.#show();
    });
    element.title = "Begin anew: no chips won or lost, nothing missed, and " + (this.#leave ? "the lesson's hand again" : "a new shoe");
    element.className = "reset";
    return element;
  }

  #settings(game: Session): void {
    const bets = made("div", "bj-bets");
    bets.setAttribute("role", "group");
    bets.setAttribute("aria-label", "Bet on the next hand");
    bets.append(made("span", "", "Next bet"), ...BETS.map((chips) => toggle(String(chips), chips === game.bet, `Bet ${chips} chips on the next hand`, () => void this.send("bet", { value: chips }))));
    const decks = made("div", "bj-bets");
    decks.setAttribute("role", "group");
    decks.setAttribute("aria-label", "Decks in the shoe");
    decks.append(made("span", "", "Decks"), ...[1, 2, 4, 6, 8].map((n) => toggle(String(n), n === (game.decks ?? 6), `A shoe of ${n} ${n > 1 ? "decks" : "deck"}, new with the next hand`, () => void this.send("decks", { value: n }))));
    const levels = made("div", "bj-bets");
    levels.setAttribute("role", "group");
    levels.setAttribute("aria-label", "Strategy");
    levels.append(made("span", "", "Strategy"), ...([["Simple", "simple", "Five rules to begin with"], ["Basic", undefined, "The best move for every hand"], ["Count", "count", "Basic strategy, changed by the true count, and bets by it"]] as const).map(([text, level, says]) =>
      toggle(text, game.level === level, says, () => void this.send("level", { value: level }))));
    const missed = Object.keys(game.record.owed).length;
    this.#below.settings.replaceChildren(
      toggle("Hints", game.hints, "Say the best move before you make yours. Moves made with it aren't counted", () => void this.send("hints")),
      opens("Chart", "The best move for every hand. Opened before a move it is help, as a hint is, and that move isn't counted", () => this.#chart()),
      toggle(missed ? `Practice misses (${missed})` : "Practice hard hands", game.drill, "Deal the hands you got wrong until you have each right twice, and others worth practicing", () => void this.send("drill")),
      toggle("Ask me the count", this.#quiz, "After each hand, ask for the Hi-Lo running count of the shoe", () => {
        this.#quiz = !this.#quiz;
        this.#show();
      }),
      levels,
      bets,
      decks,
      this.#reset(),
    );
  }
}

/** A table in a text: a hand walked through, that can be played on from any decision. */
function walk(board: HTMLElement, below: Below, t: Table, shown: Shown, index: number, keep: (index: number, words: string) => void, play: (index: number) => void, isKept: boolean): void {
  below.said.classList.toggle("short", true);
  below.settings.hidden = true;
  let width = 0;
  const cursor = replay(t.frames.length, { step: index });
  const go = (isKept = true) => {
    const { index } = cursor;
    const frame = t.frames[index]!;
    const room = board.clientWidth || 480;
    if (room !== width) {
      width = room;
      // Room for the tallest step, so that the buttons stay where they are. A table is drawn from 300 wide and shrunk to less.
      const heights = t.frames.map((_, i) => Number(/height="([\d.]+)"/.exec(draw(t, i, shown.dark, width))![1]));
      board.style.minHeight = Math.max(...heights) * Math.min(1, width / 300) + "px";
    }
    board.innerHTML = draw(t, index, shown.dark, width);
    board.setAttribute("aria-label", describe(frame));
    const results = frame.hands.map((hand) => net(frame, hand));
    const net_ = results.every((n) => n !== null) ? ` · Net ${signed(results.reduce((a, b) => a! + b!, 0)!)} chips` : "";
    below.said.replaceChildren(made("p", "", frame.action + net_));
    below.act(...(actions(frame).length ? [button("Play from here", () => play(index))] : []));
    if (isKept) keep(index, describe(frame) + " Blackjack[" + visibleBlock(t, index).replaceAll("\n", "|") + "]");
  };
  if (cursor.length > 1) below.bar.before(timeline("Step of the hand", cursor, go).element);
  go(isKept);
}

openmente.onShow((root, shown) => {
  const t = table(shown.block);
  const kept = (shown.kept ?? {}) as Kept;
  const latest = (shown.latest ?? {}) as Kept;
  let index = Number.isInteger(kept.index) && t.frames[kept.index!] ? kept.index! : 0;
  const whole = made("div", shown.dark ? "bj dark" : "bj");
  whole.style.colorScheme = shown.dark ? "dark" : "light";
  const board = made("div", "bj-table");
  board.setAttribute("role", "img");
  whole.append(made("style", "", STYLE + controlStyles), board);
  root.replaceChildren(whole);
  let below = new Below(whole);
  if (shown.graded || shown.answer || t.question) {
    const { svg, words } = cardsOnly(t, t.frames.length - 1, shown.dark, board.clientWidth);
    board.innerHTML = svg;
    board.setAttribute("aria-label", words);
    asks(below, t, shown);
    return;
  }
  let hand: Practice | undefined;
  openmente.onTutor?.((what) => what === "asked" && hand?.helped());
  /** The learner's record goes with them from one table to the next. */
  // Whichever table knows more of them.
  let from = [kept.game, kept.past, latest.game, latest.past].filter((s) => s !== undefined).sort((a, b) => knowsMore(b, a))[0];
  let quiz = kept.quiz ?? latest.quiz ?? false;
  const anew = (isPlay = false) => {
    const old = whole.lastElementChild!;
    const hadFocus = old.contains(document.activeElement);
    old.remove();
    for (const closing of whole.getAnimations()) closing.cancel();
    board.style.minHeight = "";
    below = new Below(whole, hadFocus, isPlay);
  };
  const play = (action: string, more: { block?: string; state?: Session; from?: Session }) => {
    anew(true);
    hand = new Practice(board, below, shown, quiz, (game, isQuiz, words) => {
      from = game;
      quiz = isQuiz;
      openmente.keep({ game, index, quiz }, words);
    }, shown.started ? undefined : back);
    void hand.send(action, more);
  };
  const back = (game: Session) => {
    from = game;
    hand = undefined;
    const height = whole.offsetHeight;
    anew();
    lesson(true);
    // The lesson's table is less high: the page closes up by and by, and the table comes into view with it.
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = isStill ? "auto" : "smooth";
    board.scrollIntoView({ block: "nearest", behavior });
    // Where the window is lower than the figure, the button that the keyboard is on comes into view last.
    const showButton = () => whole.contains(document.activeElement) && document.activeElement!.scrollIntoView({ block: "nearest", behavior });
    if (isStill) showButton();
    else whole.animate([{ height: height + "px" }, { height: whole.offsetHeight + "px" }], { duration: 350, easing: "ease-in-out" }).onfinish = showButton;
  };
  const lesson = (isKept: boolean) => walk(board, below, t, shown, index, (at, words) => {
    index = at;
    openmente.keep({ index, quiz, ...(from ? { past: from } : {}) }, words);
  }, (at) => {
    index = at;
    play("branch", { block: visibleBlock(t, at), ...(from ? { from } : {}) });
  }, isKept);
  if (kept.game) play("resume", { state: kept.game, ...(from ? { from } : {}) });
  else if (shown.started) play("deal", from ? { from } : {});
  else lesson(false);
});
