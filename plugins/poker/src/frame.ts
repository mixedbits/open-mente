import { response } from "./response.ts";
import { theme } from "./theme.ts";
import { controlStyles, quantity } from "@openmente/simulation-sdk/controls";
import { replayTable } from "./lesson-table.ts";
import { playTable } from "./play-table.ts";
import { position } from "./position.ts";
import type { strategy } from "./strategy.ts";
import { spotAt } from "./spot.ts";
import { draw, presentation, readTable } from "./table.ts";
import { button, made, row } from "./dom.ts";
import { marked, standingOf, type Told, type Talker } from "./pointing.ts";

interface Shown {
  block: string;
  dark: boolean;
  kept: unknown;
  graded: boolean;
  started?: boolean;
  latest?: unknown;
  answer?: { given: string | null; isOpen: boolean } | null;
}
declare const openmente: {
  onShow(draw: (root: HTMLElement, shown: Shown) => void): void;
  keep(state: unknown, words: string): void;
  give(text: string): void;
  ask(data: unknown): Promise<unknown>;
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
  tell(data: Told): void;
  onTold(hear: (data: Told | null) => void): void;
};

/**
 * A table in a reply that points at the table the learner has open: what it marks is circled on their own table,
 * and it says so. Which of the two it is, this or a table of its own, is settled once.
 */
class Talk {
  readonly #own: HTMLElement;
  readonly #at: string;
  readonly #marks: string[];
  readonly #begin: () => void;
  readonly #live = new Map<string, string>();
  readonly #talk = made("main", "poker-talk");
  readonly #where = made("p", "poker-hint");
  #isSettled = false;

  constructor(root: HTMLElement, dark: boolean, own: HTMLElement, hand: Parameters<typeof standingOf>[0], begin: () => void) {
    this.#begin = begin;
    this.#own = own;
    this.#at = standingOf(hand);
    this.#marks = marked(hand);
    this.#own.hidden = true;
    this.#talk.innerHTML = `<style>${theme(dark)}.poker-talk{padding-top:12px}.poker-hint{margin:0 0 10px;font-weight:600}.poker-talk .sim-controls{display:flex;gap:8px;flex-wrap:wrap}.poker-talk button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:8px;padding:7px 11px;background:var(--soft);color:var(--sim-accent);font-weight:600;min-height:38px;cursor:pointer}</style>`;
    const hint = this.#where;
    this.#talk.append(hint, row("moves", button("Show again", () => this.#point()), button("Show table", () => this.#unfold())));
    root.replaceChildren(this.#own, this.#talk);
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
      this.#point();
    }
    this.#where.textContent = this.#isLive ? `Shown on your board: ${this.#marks.join(", ")}.` : `Not on your board now: ${this.#marks.join(", ")}.`;
  }

  #point(): void {
    openmente.tell({ show: this.#marks, at: this.#at });
  }

  #unfold(): void {
    if (this.#isSettled && !this.#talk.isConnected) return;
    this.#isSettled = true;
    this.#talk.remove();
    this.#own.hidden = false;
    this.#begin();
  }
}

function renderReview(root: HTMLElement, analysis: typeof strategy) {
  const holdings = root.querySelector<HTMLElement>("[data-holdings]")!;
  const reset = root.querySelector<HTMLButtonElement>("[data-reset]")!;
  const pct = (ratio: number) => (ratio * 100).toFixed(1) + "%";
  const suits: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
  const items = analysis.combos.map((combo) => {
    const tile = document.createElement("div");
    tile.className = combo.heroShare === 0 ? "value" : "bluff";
    const name = document.createElement("span");
    name.textContent = (combo.cards.match(/../g) ?? []).map((card) => card[0] + suits[card[1]!]!).join(" ");
    const value = document.createElement("strong");
    tile.append(name, value);
    holdings.append(tile);
    return { combo, tile, value };
  });
  const bluffs = items.filter(({ combo }) => combo.heroShare === 1);
  const baseline =
    bluffs.reduce((sum, { combo }) => sum + combo.weight * combo.frequency, 0) /
    bluffs.reduce((sum, { combo }) => sum + combo.weight, 0);

  const percent = Number((baseline * 100).toFixed(2));
  const frequencyControl = quantity("Bet frequency per bluff combo (%)", 0, 100, percent, update);
  reset.before(frequencyControl.element);
  function update(override?: number) {
    const compare = override !== undefined;
    let total = 0,
      won = 0;
    for (const { combo, tile, value } of items) {
      const frequency = compare && combo.heroShare === 1 ? override / 100 : combo.frequency;
      const weight = combo.weight * frequency;
      total += weight;
      won += weight * combo.heroShare;
      tile.style.setProperty("--weight", pct(frequency));
      value.textContent = pct(frequency);
    }
    const equity = won / total;
    const ev = equity * (position.pot + position.call) - position.call;
    root.querySelector("[data-equity]")!.textContent = pct(equity);
    root.querySelector("[data-ev]")!.textContent = (ev >= 0.05 ? "+" : "") + ev.toFixed(1) + " chips";
    root.querySelector("[data-compare]")!.textContent = !compare
      ? "The solved mix makes call and fold nearly equal."
      : Math.abs(ev) < 0.05
        ? "Call and fold have equal EV."
        : ev > 0
          ? "Call has higher EV."
          : "Fold has higher EV.";
  }
  function restore() {
    frequencyControl.set(percent);
    update();
  }
  reset.onclick = restore;
  root.querySelector("[data-mix]")!.textContent = pct(analysis.callFrequency) + " call at equilibrium";
  restore();
  root.hidden = false;
}

openmente.onShow((root, shown) => {
  const table = readTable(shown.block);
  const gameIn = (state: unknown) => (state as { game?: { from?: unknown } } | null)?.game;
  if (shown.started) {
    const game = [shown.kept, shown.latest].map(gameIn).find((game) => game && !game.from);
    playTable(root, shown.dark, game ? { action: "resume", state: game } : { action: "deal" }, openmente);
    return;
  }
  if (!table.drill) {
    const { hand } = table;
    if (shown.graded && shown.answer) {
      const label = document.createElement("label");
      label.className = "sim-controls";
      const input = document.createElement("input");
      const winner = /^street river /m.test(shown.block) && hand.game === "holdem";
      label.textContent = winner ? "Winner (A, B or Tie)" : "Chips";
      input.inputMode = winner ? "text" : "numeric";
      input.maxLength = 10;
      input.size = 8;
      input.value = shown.answer.given ?? "";
      input.disabled = !shown.answer.isOpen;
      if (shown.answer.isOpen) input.oninput = () => openmente.give(response(winner, input.value));
      label.append(input);
      replayTable(root, hand, shown.dark, true, undefined, openmente.keep, undefined, [label]);
      return;
    }
    let kept = shown.kept;
    const pointing = !shown.graded && !shown.answer && marked(hand).length > 0;
    const stage = pointing ? document.createElement("div") : root;
    const talker: Talker = { tell: (data) => openmente.tell(data), onTold: (hear) => openmente.onTold(hear) };
    const lesson = () =>
      replayTable(stage, hand, shown.dark, shown.graded, kept, openmente.keep, {
        canFrom: (step) => spotAt(hand, step) !== undefined,
        play: (step) => play({ action: "from", block: shown.block, step }, step),
      }, [], talker);
    const play = (first: Parameters<typeof playTable>[2], step: number) => {
      kept = { step };
      playTable(stage, shown.dark, first, { ...openmente, keep: (state, words) => openmente.keep({ ...(state as object), step }, words) }, {
        text: "Return to lesson",
        act: () => {
          lesson();
          openmente.keep(kept, presentation(hand, step).still.words);
        },
      });
    };
    const begin = () => {
      const game = shown.graded ? undefined : (gameIn(shown.kept) as { from?: { step?: unknown } } | undefined);
      if (typeof game?.from?.step === "number") play({ action: "resume", state: game }, game.from.step);
      else lesson();
    };
    if (pointing) new Talk(root, shown.dark, stage, hand, begin);
    else begin();
    return;
  }
  root.innerHTML = `<style>
  ${theme(shown.dark)}
  header,section{margin:.75rem 0}
  h2,p{margin:.3rem 0}
  .decision{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}
  label{display:grid;gap:4px}
  select,button,input{font:inherit;color:inherit}
  button,select,input:not([type=range]){border:1px solid #72988a;border-radius:7px;padding:6px;background:transparent;min-height:38px;box-sizing:border-box}
  input:not([type=range]){width:8em}
  [data-check]{background:var(--sim-accent);color:var(--sim-on-accent);font-weight:600;padding-inline:12px;border-color:transparent}
  header{color:var(--sim-accent)}
  h2{font-size:18px}
  [data-review]{border-top:1px solid var(--line);padding-top:12px}
  [data-reset]{border-color:var(--line);background:var(--soft);color:var(--sim-accent);font-weight:600;padding-inline:12px}
  ${controlStyles}
  button{cursor:pointer}button:disabled{opacity:.55}
  [data-holdings]{display:grid;grid-template-columns:repeat(auto-fit,minmax(85px,1fr));gap:5px;margin:8px 0}
  [data-holdings]>div{position:relative;isolation:isolate;display:grid;text-align:center;border:1px solid var(--line);border-radius:9px;padding:7px;overflow:hidden}
  [data-holdings]>div::before{content:"";position:absolute;inset:0 auto 0 0;width:var(--weight);background:#35947355;z-index:-1}
  [data-holdings]>.bluff::before{background:#be5f4e55}
  output{display:block;min-height:1.5em;margin-top:8px}
  [data-compare]{color:var(--sim-accent);font-weight:600}
  .metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin-top:14px}
  .metrics div{border-top:1px solid var(--line);padding:9px 0;font-size:12px}
  .metrics strong{display:block;font-size:14px;overflow-wrap:anywhere}
  [hidden]{display:none}
  </style><main><div data-table></div><header><strong>Pot ${position.pot} chips · Call ${position.call} chips</strong></header>
  <section data-question><p>Choose call or fold against the equilibrium range. What equity makes the call break even?</p>
  <div class="decision"><label>Action<select aria-label="Action"><option value="">Choose</option><option value="call">Call</option><option value="fold">Fold</option></select></label>
  <label>Break-even equity (%)<input aria-label="Break-even equity (%)" inputmode="decimal" maxlength="13" placeholder="Percent"></label>
  <button type="button" data-check>Check and reveal</button></div>
  <output aria-live="polite"></output></section>
  <section data-review hidden><h2>Opponent’s betting range</h2><p data-mix></p><p>Green shows value bets. Red shows bluffs. Each tile shows the bet frequency for one combo.</p>
  <div data-holdings></div>
  <button type="button" data-reset>Use solver frequencies</button>
  <div class="metrics"><div>Equity<strong data-equity></strong></div><div>Call EV<strong data-ev></strong></div><div>Fold EV<strong>0 chips</strong></div></div>
  <p data-compare aria-live="polite"></p></section></main>`;
  root.querySelector("[data-table]")!.innerHTML = draw(shown.dark);
  const question = root.querySelector<HTMLElement>("[data-question]")!;
  const select = question.querySelector("select")!;
  const input = question.querySelector("input")!;
  const check = question.querySelector("button")!;
  const message = question.querySelector("output")!;
  const review = root.querySelector<HTMLElement>("[data-review]")!;
  if (shown.graded && !shown.answer) {
    question.hidden = true;
    return;
  }
  const [action = "", equity = ""] = (shown.answer?.given ?? "").split("/").map((x) => x.trim());
  select.value = action;
  input.value = equity;
  const given = () =>
    select.value && /^\d{1,3}(?:\.\d{1,8})?$/.test(input.value.trim()) && Number(input.value) <= 100
      ? select.value + " / " + input.value.trim()
      : "";
  if (shown.answer) {
    check.hidden = true;
    select.disabled = input.disabled = !shown.answer.isOpen;
    select.onchange = input.oninput = () => {
      if (shown.answer?.isOpen) openmente.give(given());
    };
    return;
  }
  check.onclick = async () => {
    if (check.disabled) return;
    const decision = given();
    if (!decision) {
      message.textContent = "Choose an action and enter an equity between 0 and 100.";
      return;
    }
    select.disabled = input.disabled = check.disabled = true;
    try {
      const result = (await openmente.ask({ spot: "river-call-v1", given: decision })) as {
        score: number;
        feedback: string;
        strategy: typeof strategy;
      } | null;
      if (!result) throw Error("No analysis is available for this answer.");
      message.textContent = (result.score ? "Correct. " : "Check the equity. ") + result.feedback;
      renderReview(review, result.strategy);
      check.hidden = true;
    } catch (error) {
      message.textContent = (error as Error).message;
    } finally {
      if (!check.hidden) select.disabled = input.disabled = check.disabled = false;
    }
  };
});
