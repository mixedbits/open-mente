import { replay } from "@openmente/simulation-sdk";
import { timeline } from "@openmente/simulation-sdk/controls";
import { isPlayed, NAMES, readBlock } from "./block.ts";
import { codeOf, type Algorithm } from "./code.ts";
import { freshBlock, otherBlock } from "./fresh.ts";
import { growthBlock, isGrowth, readGrowth } from "./growth.ts";
import { showGrowth } from "./growthFrame.ts";
import { isInterview, readInterview } from "./interview.ts";
import { showInterview } from "./interviewFrame.ts";
import { highlighted } from "./highlight.ts";
import { draw } from "./motion.ts";
import { canWrite, codesIn } from "./own.ts";
import { showOwn } from "./ownFrame.ts";
import { picture, stateOf, wordsOf } from "./picture.ts";
import type { Decision, Step } from "./record.ts";
import { hasAsk, questionIn } from "./questions.ts";
import { runOf } from "./runs.ts";
import { style } from "./style.ts";
import { given, moved, nameOf, newTurn, turnIn, type Turn } from "./turn.ts";

interface Shown { block: string; dark: boolean; graded: boolean; started?: boolean; kept: unknown; answer?: { given: string | null; isOpen: boolean } | null }
declare const openmente: {
  give(text: string): void;
  keep(state: unknown, words: string): void;
  onShow(draw: (root: HTMLElement, shown: Shown) => void): void;
  /** Runs Python in the app's sandbox. Apps before 0.8.2 don't have it. */
  python?(code: string): Promise<unknown>;
};
/** What is kept: the block when it isn't the figure's own, with what a chart was opened from (`back`), and how far the learner is in watching it and in making its moves. */
interface Kept { block?: unknown; mode?: unknown; step?: unknown; furthest?: unknown; turn?: unknown; n?: unknown; order?: unknown; back?: unknown; growth?: unknown; practice?: unknown; codes?: unknown; isRun?: unknown }
/** What stays, whatever the learner looks at meanwhile: how far they are in interview practice, and the code they wrote. */
const staying = ({ practice, codes }: Kept): Kept => ({ ...(practice ? { practice } : {}), ...(codes ? { codes } : {}) });

function made<K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(tag), { textContent: text });
}
function button(text: string, act: () => void): HTMLButtonElement {
  return Object.assign(made("button", text), { type: "button", onclick: act });
}
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

type Again = (block: string, kept: Kept, focus?: string) => void;
const MODES = { watch: "Watch", play: "Your move", own: "Your code" };
/** What stands above a run: how to go through it, and what else there is. `here` is where the learner is now. */
function fillBar(bar: HTMLElement, { shown, block, kept, again, mode, hasMoves, here }: { shown: Shown; block: string; kept: Kept; again: Again; mode: keyof typeof MODES; hasMoves: boolean; here: () => Kept }): void {
  const asked = readBlock(block);
  const can = { watch: true, play: hasMoves, own: Boolean(openmente.python) && canWrite(asked.run) };
  if (can.play || can.own) {
    const modes = Object.assign(document.createElement("div"), { className: "modes" });
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "How to go through it");
    for (const to of ["watch", "play", "own"] as const) {
      if (!can[to]) continue;
      const each = button(MODES[to], () => to !== mode && again(block, { ...here(), mode: to }, MODES[to]));
      each.setAttribute("aria-pressed", String(to === mode));
      modes.append(each);
    }
    bar.append(modes);
  }
  if (shown.started) {
    const which = document.createElement("select");
    which.setAttribute("aria-label", "Algorithm");
    which.append(...Object.entries(NAMES).map(([run, name]) => Object.assign(made("option", name), { value: run, selected: run === asked.run })));
    which.onchange = () => again(freshBlock(which.value as Algorithm), { mode });
    bar.append(which);
  }
  if (shown.started || mode === "own") bar.append(button("New numbers", () => again(otherBlock(asked), { mode })));
  if (shown.started) bar.append(button("Interview", () => again("kind: algorithms.interview", { back: { ...here(), mode } })));
  const growth = growthBlock(asked.run);
  if (growth) {
    const each = button("Growth", () => again(growth, { ...(kept.growth as Kept | undefined), back: { ...here(), mode } }, BACK));
    each.title = "How its work grows";
    bar.append(each);
  }
  bar.hidden = !bar.childElementCount;
}

/** Draws one run, to watch or to work through. `again` puts another in its place. */
function show(root: HTMLElement, shown: Shown, block: string, kept: Kept, again: Again): { close(): void; remember(): void } {
  const { dark } = shown;
  // One that asks something stays at its start wherever it is shown, also when it was answered.
  const graded = shown.graded || hasAsk(block);
  const asked = readBlock(block);
  const run = runOf(asked);
  const { steps, decisions, todo = [] } = run;
  const isPlay = !graded && decisions.length > 0 && (kept.mode === "play" || (kept.mode !== "watch" && isPlayed(shown.block)));
  let turn: Turn = turnIn(kept.turn, run);
  // In a question that counts it stays at its start: what comes next may be what is asked.
  const cursor = replay(graded ? 1 : steps.length, graded ? null : kept);
  let furthest = Math.max(cursor.index, Number.isInteger(kept.furthest) ? Math.min(kept.furthest as number, steps.length - 1) : 0);

  root.innerHTML = `<style>${style(dark)}</style><main><header><h1></h1><p class="chips counts"></p></header><div class="bar"></div>
    <div class="run"><ul class="chips todo" aria-label="To do"></ul><div class="stage"><div></div></div><p class="say" aria-live="polite"></p></div>
    <figure><figcaption>Python</figcaption><pre tabindex="0" aria-label="The code"><code></code></pre></figure></main>`;
  const find = (at: string) => root.querySelector<HTMLElement>(at)!;
  find("h1").textContent = NAMES[asked.run];
  const lines = codeOf(asked.run).map((line) => {
    const element = document.createElement("span");
    element.append(...highlighted(line));
    return element;
  });
  find("code").append(...lines);
  const tasks = todo.map((task) => made("li", task));
  find(".todo").append(...tasks);
  find(".todo").hidden = !tasks.length;
  const mark = (all: HTMLElement[], at: number | undefined) => all.forEach((each, i) => (i === at ? each.setAttribute("aria-current", "step") : each.removeAttribute("aria-current")));

  const board = find(".stage>div");
  const say = find(".say");
  let drawn = -1;
  const count = ({ counts }: Step) => find(".counts").replaceChildren(...Object.entries(counts).map(([name, n]) => {
    const chip = made("span", `${name} `);
    chip.append(made("b", String(n)));
    return chip;
  }));
  /** Long code scrolls in its own box, and the page stays where it is. */
  const showLine = ({ offsetTop, offsetHeight }: HTMLElement, isSmooth: boolean) => {
    const box = find("pre");
    if (offsetTop < box.scrollTop + offsetHeight || offsetTop + 2 * offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: offsetTop - box.clientHeight / 2, behavior: isSmooth ? "smooth" : "auto" });
  };
  const drawStep = (index: number) => {
    const step = steps[index]!;
    // One step on is played out; a jump is just drawn.
    const isNext = index === drawn + 1 && drawn >= 0 && !isStill();
    draw(board, picture(asked, run, index, Math.max(240, Math.min(560, Math.floor(board.clientWidth) || 480)), dark, graded), isNext ? (step.moved ?? {}) : null);
    drawn = index;
    board.firstElementChild!.setAttribute("role", "img");
    board.firstElementChild!.setAttribute("aria-label", stateOf(run, index));
    say.textContent = step.say;
    count(step);
    mark(lines, step.line);
    showLine(lines[step.line]!, isNext);
    mark(tasks, step.doing);
  };

  const rows = block.split(/\r?\n/).map((row) => row.trim()).filter((row) => /^(run|input|target|size|start)\s*:/i.test(row)).join(", ");
  const own = block === shown.block ? {} : { block };
  const keep = (words: string) => openmente.keep({ ...own, ...staying(kept), mode: isPlay ? "play" : "watch", ...cursor.snapshot(), furthest, turn }, `An algorithms.run figure (${rows}). ${words}`);

  const { element: playing, measure, draw: drawTurn, stop, keepTurn } = panel();
  /** Room for the longest of what will be said and counted, so that what is pressed stays where it is. In a question, only for what is seen. */
  const makeRoom = () => {
    const seen = graded ? steps.slice(0, 1) : steps;
    const header = find("header");
    header.style.minHeight = say.style.minHeight = "";
    count(seen.at(-1)!);
    header.style.minHeight = `${header.offsetHeight}px`;
    say.style.minHeight = `${Math.max(...seen.map((step) => ((say.textContent = step.say), say.offsetHeight)))}px`;
    if (isPlay) measure();
    answering?.measure();
  };

  /** Where the learner makes the moves: what is asked, what can be said to it, and what came of the last one. */
  function panel() {
    const element = document.createElement("div");
    element.className = "turn";
    const ask = Object.assign(made("p", ""), { className: "ask", tabIndex: -1 });
    ask.setAttribute("aria-live", "polite");
    const reply = Object.assign(document.createElement("div"), { className: "reply" });
    reply.setAttribute("role", "status");
    const said = made("p", "");
    reply.append(said);
    const options = Object.assign(document.createElement("div"), { className: "sim-controls options" });
    element.append(ask, options, reply);
    let timer: number | undefined;

    const place = (turn: Turn) => (turn.at < decisions.length ? decisions[turn.at]!.at : steps.length - 1);
    const score = (first = turn.first) => `${first} of ${decisions.length} right at the first try.`;
    const keepTurn = () => {
      const decision = decisions[turn.at];
      keep(`${decision
        ? `The learner is making the moves, at ${turn.at + 1} of ${decisions.length}, ${turn.first} right at the first try. They are asked: ${decision.ask}${turn.tried.length ? ` They tried ${turn.tried.map((each) => nameOf(run, each, decision.at)).join(", ")}: wrong.` : ""} Don't tell them the answer unless they ask for it: help them find it.`
        : `The learner has gone through all the moves: ${score()} The others took more tries, or they asked to be shown.`} ${wordsOf(run, place(turn))}`);
    };
    const act = (result: { turn: Turn; said: string }) => {
      const isOn = result.turn.at > turn.at;
      turn = result.turn;
      furthest = Math.max(furthest, place(turn));
      said.textContent = result.said;
      said.classList.toggle("bad", !isOn);
      keepTurn();
      if (!isOn) return drawTurn(true);
      // The run goes on by itself to the next thing to decide.
      const to = place(turn);
      const each = Math.min(480, 2600 / Math.max(1, to - drawn));
      cover([]);
      ask.textContent = "…";
      options.replaceChildren();
      ask.focus({ preventScroll: true });
      const on = () => {
        if (drawn >= to || isStill()) return drawTurn(false);
        drawStep(drawn + 1);
        timer = window.setTimeout(on, drawn >= to ? Math.max(each, 430) : each);
      };
      on();
    };
    /** Buttons over the cells, lists or nodes that can be tapped. */
    const cover = (keys: string[], row?: Decision["pick"]) => {
      board.querySelectorAll("button").forEach((each) => each.remove());
      const svg = board.querySelector("svg")!;
      const { width, height } = svg.viewBox.baseVal;
      for (const key of keys) {
        const slot = svg.querySelector<SVGGraphicsElement>(`[data-s="${key}"]`)!.getBBox();
        const tile = row === "l" ? undefined : svg.querySelector<SVGGraphicsElement>(`[data-k="${key}"]`)?.getBBox();
        const { x, y, width: wide, height: high } = tile ?? slot;
        const tap = button("", () => act(moved(run, turn, key)));
        const [r, at] = key.slice(1).split(":").map(Number);
        const value = row === "n" ? undefined : row === "l" ? steps[drawn]!.lists!.lists[r!]!.join(" ") : steps[drawn]!.rows[r!]!.cells[at!];
        const isTried = turn.tried.includes(key);
        tap.setAttribute("aria-label", `${nameOf(run, key, drawn)}${value === undefined ? "" : `: ${value === null || value === "" ? "empty" : value}`}${isTried ? ", not this one" : ""}`);
        tap.disabled = isTried;
        const share = (n: number, of: number) => `${(100 * n) / of}%`;
        Object.assign(tap.style, { left: share(x, width), top: share(y, height), width: share(wide, width), height: share(high, height) });
        board.append(tap);
      }
    };
    const keysFor = (pick: NonNullable<Decision["pick"]>) => [...board.querySelectorAll<SVGElement>("[data-s]")].map((each) => each.dataset["s"]!).filter((key) => (pick === "l" ? /^l\d+$/.test(key) : key.startsWith(`${pick}:`) && !steps[drawn]!.net?.nodes.some(({ id, mark }) => mark === "dim" && key === `n:${id}`)));
    const choicesOf = (decision: Decision | undefined): HTMLButtonElement[] => {
      if (!decision) return [button("Start over", restart), ...(shown.started ? [] : [button("New numbers", () => again(otherBlock(asked), { mode: "play" }))])];
      const said = (decision.options ?? []).map((option) => Object.assign(button(option, () => act(moved(run, turn, option))), { disabled: turn.tried.includes(option) }));
      return [...said, Object.assign(button("Show me", () => act(given(run, turn))), { className: "quiet" })];
    };
    const restart = () => {
      turn = newTurn();
      said.textContent = "";
      keepTurn();
      drawTurn(true);
    };
    function drawTurn(takesFocus: boolean) {
      if (drawn !== place(turn)) drawStep(place(turn));
      const decision = decisions[turn.at];
      // Of what is to be done, what is asked about.
      if (decision) mark(tasks, steps[decision.at + 1]!.doing);
      ask.textContent = decision ? decision.ask : `All done: ${score()}`;
      options.replaceChildren(...choicesOf(decision));
      cover(decision?.pick ? keysFor(decision.pick) : [], decision?.pick);
      if (takesFocus) ask.focus({ preventScroll: true });
    }
    const measure = () => {
      const now = [ask.textContent, said.textContent];
      ask.style.minHeight = reply.style.minHeight = options.style.minHeight = "";
      const most = (element: HTMLElement, fill: (decision: Decision | undefined) => void) => {
        element.style.minHeight = `${Math.max(...[...decisions, undefined].map((decision) => (fill(decision), element.offsetHeight)))}px`;
      };
      most(ask, (decision) => (ask.textContent = decision?.ask ?? `All done: ${score(decisions.length)}`));
      most(options, (decision) => options.replaceChildren(...choicesOf(decision)));
      most(reply, (decision) => (said.textContent = decision ? [given(run, { ...turn, at: decisions.indexOf(decision) }).said, `Right. ${decision.note ?? ""}`, `Not that one. ${decision.rule}`].reduce((one, other) => (other.length > one.length ? other : one)) : ""));
      [ask.textContent, said.textContent] = now as [string, string];
    };
    return { element, measure, draw: drawTurn, keepTurn, stop: () => window.clearTimeout(timer) };
  }

  const keepStep = () => keep(`The learner is at step ${cursor.index + 1} of ${steps.length}, and has seen ${furthest + 1 === steps.length ? "them all" : `none after step ${furthest + 1}`}. ${wordsOf(run, cursor.index)}`);
  if (!graded) {
    fillBar(find(".bar"), { shown, block, kept, again, mode: isPlay ? "play" : "watch", hasMoves: decisions.length > 0, here: () => ({ ...own, ...cursor.snapshot(), furthest, turn }) });
    if (isPlay) say.after(playing);
    else {
      say.after(timeline("Step", cursor, () => {
        drawStep(cursor.index);
        furthest = Math.max(furthest, cursor.index);
        keepStep();
      }).element);
    }
  } else find(".bar").hidden = true;
  const answering = shown.answer && hasAsk(block) ? answerPanel(block, shown.answer) : null;
  if (answering) say.after(answering.element);
  // Nothing is counted at the start, and what will be may be what is asked.
  find(".counts").hidden = hasAsk(block);
  const redraw = () => {
    stop();
    makeRoom();
    drawn = -1;
    if (isPlay) drawTurn(false);
    else drawStep(cursor.index);
  };
  redraw();
  let width = board.clientWidth;
  const sizes = new ResizeObserver(() => {
    if (board.clientWidth === width) return;
    width = board.clientWidth;
    redraw();
  });
  sizes.observe(board);
  return {
    close: () => {
      stop();
      sizes.disconnect();
    },
    remember: isPlay ? keepTurn : keepStep,
  };
}

const BRACKETS: Record<string, string> = { "(": "round bracket (", "[": "square bracket [", "{": "curly bracket {" };
/** Where a question is answered: values pressed in their order, or a number. What is given goes to the app, and nothing is said of it. */
function answerPanel(block: string, { given, isOpen }: NonNullable<Shown["answer"]>): { element: HTMLElement; measure(): void } {
  const { tiles, isSet } = questionIn(block);
  const element = Object.assign(document.createElement("div"), { className: "turn" });
  if (!tiles) {
    const label = made("label", "Your answer");
    label.className = "number";
    const input = Object.assign(document.createElement("input"), { type: "text", inputMode: "numeric", maxLength: 6, autocomplete: "off", value: given ?? "", disabled: !isOpen });
    input.oninput = () => openmente.give(input.value.trim());
    label.append(input);
    element.append(label);
    return { element, measure() {} };
  }
  /** Places among the tiles, in the order they were pressed. */
  let chosen: number[] = [];
  for (const each of given?.split(" ") ?? []) {
    const at = tiles.findIndex((tile, i) => tile === each && !chosen.includes(i));
    if (at >= 0) chosen.push(at);
  }
  const heading = made("p", "Your answer");
  heading.className = "ask";
  const answer = Object.assign(document.createElement("p"), { className: "given" });
  answer.setAttribute("role", "status");
  const tray = Object.assign(document.createElement("div"), { className: "tray" });
  tray.setAttribute("role", "group");
  tray.setAttribute("aria-label", "To choose from");
  const fill = (places: number[]) => answer.replaceChildren(...(places.length ? places.flatMap((i) => [made("b", tiles[i]!), " "]) : [made("span", !isOpen ? "None" : isSet ? "Press each one that belongs." : "Press them in order. Press one again to take it back.")]));
  const buttons = tiles.map((tile, i) => Object.assign(button(tile, () => {
    chosen = chosen.includes(i) ? chosen.filter((each) => each !== i) : [...chosen, i];
    drawAnswer();
    openmente.give(chosen.map((each) => tiles[each]!).join(" "));
  }), { disabled: !isOpen }));
  const drawAnswer = () => {
    fill(chosen);
    buttons.forEach((each, i) => each.setAttribute("aria-pressed", String(chosen.includes(i))));
  };
  // A reader may pass over a bracket without a word.
  buttons.forEach((each) => { const name = BRACKETS[each.textContent!]; if (name) each.setAttribute("aria-label", name); });
  tray.append(...buttons);
  element.append(heading, answer, ...(isOpen ? [tray] : []));
  drawAnswer();
  return { element, measure() {
    answer.style.minHeight = "";
    answer.style.minHeight = `${Math.max(...[tiles.map((_, i) => i), []].map((places) => (fill(places), answer.offsetHeight)))}px`;
    fill(chosen);
  } };
}

/** The button that leads from a chart to the run it was opened from. */
const BACK = "Back to the steps";

/** The input that was kept, when it can still be read. */
function keptBlock({ block }: Kept): string | null {
  if (typeof block !== "string") return null;
  try {
    (isGrowth(block) ? readGrowth : isInterview(block) ? readInterview : readBlock)(block);
    return block;
  } catch {
    return null;
  }
}

let now: ReturnType<typeof show> | undefined;
openmente.onShow((root, shown) => {
  const kept = (shown.graded || hasAsk(shown.block) ? {} : shown.kept ?? {}) as Kept;
  const open = (block: string, from: Kept) => {
    now?.close();
    const again = (next: string, nextKept: Kept, focus?: string) => {
      const pressed = focus ?? document.activeElement!.textContent;
      open(next, { ...staying(from), ...nextKept });
      now!.remember();
      // What was pressed is there again, and the keyboard stays on it; or else it goes to what is asked.
      ([...root.querySelectorAll<HTMLElement>(".bar button, select")].find((each) => each.textContent === pressed) ?? root.querySelector<HTMLElement>(".ask") ?? root.querySelector<HTMLElement>(".bar button"))?.focus({ preventScroll: true });
    };
    if (!isGrowth(block) && !isInterview(block)) {
      const asked = readBlock(block);
      if (from.mode === "own" && openmente.python && canWrite(asked.run)) {
        const { step, furthest, turn } = from;
        const own = { ...(block === shown.block ? {} : { block }), step, furthest, turn };
        now = showOwn(root, {
          dark: shown.dark, block, codes: codesIn(from.codes), python: openmente.python,
          isRun: from.isRun === true,
          edited: (codes) => (from.codes = codes),
          keep: (words) => openmente.keep({ ...own, ...staying(from), mode: "own" }, words),
          fillBar: (bar) => fillBar(bar, { shown, block, kept: from, again, mode: "own", hasMoves: runOf(asked).decisions.length > 0, here: () => own }),
          watch: (next) => again(next, { mode: "own", isRun: true }, "Your code"),
        });
        return;
      }
      now = show(root, shown, block, from, again);
      return;
    }
    const own = block === shown.block ? {} : { block };
    const back = from.back && typeof from.back === "object" ? (from.back as Kept) : null;
    if (isInterview(block)) {
      let practice = from.practice;
      now = showInterview(root, {
        dark: shown.dark, graded: shown.graded, kept: practice,
        keep: (state, words) => openmente.keep({ ...own, ...staying(from), practice: (practice = state), ...(back ? { back } : {}) }, words),
        back: back ? () => again(keptBlock(back) ?? shown.block, { ...back, practice }, "Interview") : undefined,
      });
      return;
    }
    now = showGrowth(root, {
      dark: shown.dark, graded: shown.graded, block, kept: from,
      keep: (state, words) => openmente.keep({ ...own, ...staying(from), ...state, ...(back ? { back } : {}) }, `An algorithms.growth chart. ${words}`),
      back: back ? (growth) => again(keptBlock(back) ?? shown.block, { ...back, growth }, "Growth") : undefined,
    });
  };
  const block = keptBlock(kept);
  open(block ?? shown.block, block || !kept.block ? kept : {});
  // One opened by itself is what the learner is at, also before they press anything, so the tutor is told. What was kept before stays.
  if (shown.started && !shown.kept) now!.remember();
});
