import { NAMES, readBlock, saidOf } from "./block.ts";
import { editor } from "./editor.ts";
import { draw } from "./motion.ts";
import { casesFor, inputRun, namesIn, outcomeOf, ownInWords, ownRun, pythonFor, stubOf, withCode, type Cell, type Codes, type OwnRun, type OwnStep, type Told } from "./own.ts";
import { drawNet } from "./net.ts";
import { drawGrid, drawRow } from "./picture.ts";
import type { Row } from "./record.ts";
import { style } from "./style.ts";
import { colors } from "./theme.ts";
import { replay } from "@openmente/simulation-sdk";
import { timeline } from "@openmente/simulation-sdk/controls";

const made = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), { textContent: text, className });
const button = (text: string, act: () => void, className = "") => Object.assign(made("button", text, className), { type: "button", onclick: act });
/** What the learner's code put there is only ever text. */
const plain = <T extends Cell>(value: T) => (typeof value === "string" ? value.replace(/[&<>]/g, (each) => `&#${each.charCodeAt(0)};`) : value);

/** The lists of a step under one another, each in the room it needs at its fullest. */
function ownPicture({ slots, steps }: OwnRun, { drawn, net }: OwnStep, width: number, dark: boolean): string {
  const c = colors(dark);
  let [y, svg] = [4, ""];
  if (net) {
    const made = drawNet({ ...net, nodes: net.nodes.map((node) => ({ ...node, value: plain(node.value), ...(node.note ? { note: plain(node.note) } : {}) })) }, steps.map(({ net }) => net!), y, width, c);
    svg += made.svg;
    y += made.height;
  }
  slots.forEach((slot, s) => {
    const each = drawn[s];
    let made: { svg: string; height: number };
    if (slot.as === "grid") {
      const heads = (count: number) => Array.from({ length: count }, (_, i) => i);
      const grid = each && "down" in each ? each : null;
      made = drawGrid({ name: slot.name, down: heads(slot.down), across: heads(slot.across), cells: heads(slot.down).map((i) => (grid?.cells[i] ?? []).map(plain)), marks: heads(slot.down).map((i) => grid?.marks[i] ?? []) }, y, width, c);
      // Two tables have places of their own.
      made.svg = made.svg.replaceAll('"g:', `"g${s}:`);
    } else {
      const row = (each && !("down" in each) ? each : { name: slot.name, cells: [], marks: [], room: slot.across, hasBars: slot.hasBars }) as Row;
      const values = slot.hasBars ? steps.flatMap(({ drawn }) => (drawn[s] as Row | null)?.cells.filter((cell) => typeof cell === "number") ?? []) : [];
      made = drawRow({ ...row, cells: row.cells.map(plain) }, s, y, { width, deepest: slot.deepest, least: Math.min(...values), most: Math.max(...values) }, c);
    }
    if (each) svg += made.svg;
    y += made.height;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${y}" font-family="system-ui, sans-serif">${svg}</svg>`;
}

/** The learner writes the function, and watches what it does. `isRun`: it is run at once. */
export function showOwn(root: HTMLElement, { dark, block, codes, python, isRun, edited, keep, fillBar, watch }: {
  dark: boolean; block: string; codes: Codes; isRun: boolean;
  python(code: string): Promise<unknown>;
  edited(codes: Codes): void;
  keep(words: string): void;
  fillBar(bar: HTMLElement): void;
  watch(block: string): void;
}): { close(): void; remember(): void } {
  const asked = readBlock(block);
  const { run } = asked;
  const todo = "operations" in asked ? asked.operations.map(saidOf) : [];
  const rows = block.split(/\r?\n/).filter((row) => !/^\s*(kind|title|mode)\s*:/i.test(row)).join(", ");
  const stub = stubOf(run);
  root.innerHTML = `<style>${style(dark)}</style><main class="own"><header><h1></h1><p class="chips"></p></header><div class="bar"></div>
    <div class="write"><figure><figcaption>Your Python</figcaption></figure><div class="sim-controls options"></div><p class="keys" id="keys">Tab indents. Escape, then Tab, leaves the code.</p><div class="reply" role="status"><p></p></div></div>
    <div class="run"><ul class="chips todo" aria-label="To do"></ul><div class="stage"><div role="img"></div></div><ul class="chips names" aria-label="Names"></ul><p class="say" aria-live="polite"></p><div class="time"></div><div class="printed" hidden><p>Printed</p><pre tabindex="0" aria-label="Printed"></pre></div></div></main>`;
  const find = (at: string) => root.querySelector<HTMLElement>(at)!;
  find("h1").textContent = NAMES[run];
  fillBar(find(".bar"));
  const tasks = todo.map((task) => made("li", task));
  find(".todo").append(...tasks);
  find(".todo").hidden = !tasks.length;
  const [board, say, names, reply] = [find(".stage>div"), find(".say"), find(".names"), find(".reply")];

  let outcome = "They haven't run it yet.";
  let timer: number | undefined;
  let isClosed = false;
  const remember = () => {
    window.clearTimeout(timer);
    timer = undefined;
    const code = write.area.value;
    keep(`The learner writes ${namesIn(run).join(", ")} in Python themselves, for ${NAMES[run]} (${rows}). Their code, with ⏎ where a line ends: ${(code.length > 1300 ? `${code.slice(0, 1300)}…` : code).replaceAll("\n", "⏎")} That was their code. ${outcome} Help them find what is wrong with a hint or a question: don't write it for them unless they ask.`);
  };
  const talk = (text: string, as: "" | "bad" | "plain" = "", ...more: HTMLElement[]) => {
    const said = made("p", text, as);
    if (more.length) said.append(" ", ...more);
    reply.replaceChildren(said);
  };

  const again = button("Start over", () => {
    const [was, to] = [write.area.value, again.textContent === "Start over" ? stub : before];
    before = was;
    write.set(to);
    again.textContent = to === stub ? "Bring my code back" : "Start over";
    again.disabled = false;
  }, "quiet");
  let before = stub;
  const write = editor(codes.find(([each]) => each === run)?.[1] ?? stub, {
    edited() {
      // What they had stays kept until there is something else to keep.
      if (write.area.value !== stub) edited((codes = withCode(codes, run, write.area.value)));
      outcome = "They changed it since it last ran.";
      if (now) talk("The code has changed since it ran.", "plain");
      find(".run").classList.toggle("old", Boolean(now));
      again.textContent = "Start over";
      again.disabled = write.area.value === stub;
      window.clearTimeout(timer);
      timer = window.setTimeout(remember, 700);
    },
    run: () => void go(),
  });
  again.disabled = write.area.value === stub;
  find("figure").append(write.element);
  const runIt = button("Run", () => void go(), "sim-play");
  runIt.title = "Ctrl or ⌘ with Enter";
  find(".options").append(runIt, again);

  /** The run that is drawn, once there is one. */
  let now: OwnRun | null = null;
  /** Before it runs there is its input to see. */
  const input = inputRun(asked);
  let cursor = replay(1, null);
  let drawn = -1;
  const fill = ({ names: all, calls }: OwnStep) => {
    names.replaceChildren(...all.map(({ name, value, isNew }) => {
      const each = made("li", `${name} `, isNew ? "new" : "");
      each.append(made("b", value));
      return each;
    }));
    find(".chips").replaceChildren(...(now && now.most.calls > 1 ? [made("span", `Open calls ${calls}`)] : []));
  };
  const drawStep = () => {
    const shown = now ?? input;
    const step = shown.steps[cursor.index]!;
    const isNext = cursor.index === drawn + 1 && drawn >= 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (shown.slots.length || step.net) draw(board, ownPicture(shown, step, Math.max(240, Math.min(560, Math.floor(board.clientWidth) || 480)), dark), isNext ? step.moved : null);
    board.setAttribute("aria-label", ownInWords(step));
    drawn = cursor.index;
    fill(step);
    say.textContent = now ? step.say : todo.length ? "It will do these, one after another." : `It will be called with this: ${step.say.replace(" is called.", "")}.`;
    tasks.forEach((each, i) => (now && i === step.doing ? each.setAttribute("aria-current", "step") : each.removeAttribute("aria-current")));
    if (now && !find(".run").classList.contains("old")) write.mark(step.line);
  };
  /** Room for the longest of what will be said, so that what is pressed stays where it is. */
  const redraw = () => {
    const { steps, slots } = now ?? input;
    find(".stage").hidden = !slots.length && !steps[0]!.net;
    say.style.minHeight = names.style.minHeight = "";
    const longest = (size: (step: OwnStep) => number) => [...steps].sort((one, other) => size(other) - size(one)).slice(0, 4);
    const high = (element: HTMLElement, all: OwnStep[], put: (step: OwnStep) => void) => (element.style.minHeight = `${Math.max(0, ...all.map((step) => (put(step), element.offsetHeight)))}px`);
    if (now) {
      high(say, longest(({ say }) => say.length), (step) => (say.textContent = step.say));
      high(names, longest(({ names }) => names.reduce((sum, { name, value }) => sum + name.length + value.length + 5, 0)), fill);
    }
    drawn = -1;
    drawStep();
  };

  async function go(): Promise<void> {
    if (runIt.getAttribute("aria-disabled") === "true") return;
    const code = write.area.value;
    const cases = casesFor(run, block);
    // It keeps the focus, which a disabled button would drop.
    runIt.setAttribute("aria-disabled", "true");
    runIt.textContent = "Running…";
    let told: Told | null = null;
    try {
      told = (await python(pythonFor(run, code, cases))) as Told;
    } catch (error) {
      if (!isClosed) talk((outcome = (error as Error).message), "bad");
    }
    if (isClosed) return;
    runIt.removeAttribute("aria-disabled");
    runIt.textContent = "Run";
    if (!told) return remember();
    const { isRight, say: said, bad } = outcomeOf(run, told, cases);
    outcome = `They ran it. ${said}`;
    now = told.steps?.length ? ownRun(asked, told) : null;
    talk(`${said}${told.isCut ? ` The first ${now!.steps.length} steps are shown.` : ""}`, isRight ? "" : "bad", ...(bad ? [button("Watch that one", () => watch(bad), "link")] : []));
    find(".run").classList.remove("old");
    cursor = replay(now?.steps.length ?? 1, null);
    // An error is best seen where it happens.
    if (now && told.end === "error" && !told.isCut) cursor.seek(now.steps.length - 1);
    find(".time").replaceChildren(...(now ? [timeline("Step", cursor, drawStep).element] : []));
    find(".printed").hidden = !told.printed;
    find(".printed pre").textContent = told.printed ?? "";
    // Typed on while it ran: what is shown is of the code before.
    if (write.area.value !== code) {
      find(".run").classList.add("old");
      outcome += " They changed it since.";
      write.mark();
    } else write.mark(now || !told.line ? undefined : told.line - 1);
    redraw();
    remember();
  }

  redraw();
  if (isRun) void go();
  let width = board.clientWidth;
  const sizes = new ResizeObserver(() => {
    if (board.clientWidth === width) return;
    width = board.clientWidth;
    redraw();
  });
  sizes.observe(find(".run"));
  return {
    close() {
      isClosed = true;
      if (timer) remember();
      sizes.disconnect();
    },
    remember,
  };
}
