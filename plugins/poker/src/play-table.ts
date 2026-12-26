import { controlStyles } from "@openmente/simulation-sdk/controls";
import { GAMES } from "./games.ts";
import type { practice } from "./practice.ts";
import { presentation, readTable } from "./table.ts";
import { theme } from "./theme.ts";

type Reply = NonNullable<ReturnType<typeof practice>>;
interface App {
  ask(data: unknown): Promise<unknown>;
  keep(state: unknown, words: string): void;
}
const STEP = 650;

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

function made<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}
function button(text: string, act: () => void, className = ""): HTMLButtonElement {
  const element = made("button", className, text);
  element.type = "button";
  element.onclick = act;
  return element;
}

/** A table for two against the plugin's opponent. The worker holds the rules; this draws what it says and sends the moves. */
export function playTable(root: HTMLElement, dark: boolean, first: { action: string; [key: string]: unknown }, app: App, leave?: () => void) {
  root.innerHTML = `<style>
    ${theme(dark)}
    ${controlStyles}
    .state{display:flex;gap:8px;align-items:baseline;margin:14px 0 0;font-weight:600;min-height:3em}
    .state small{margin-left:auto;font-weight:500;opacity:.8;white-space:nowrap}
    .moves,.sizes{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
    .moves{min-height:42px}
    .moves button{flex:1 1 90px;min-height:42px}
    .sizes>*{flex:1 1 60px}
    .sizes input[type=range]{flex:1 1 100%;margin:0}
    .quiet label{display:flex;align-items:center;gap:6px;font-size:13px}
    .quiet select{font:inherit;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:9px;min-height:36px;padding:4px 6px;max-width:100%}
    .cards button{flex:1 1 44px;font-size:16px;min-height:46px}
    .cards button[aria-pressed=true]{background:var(--soft);border-color:var(--sim-accent);opacity:.65;text-decoration:line-through}
    .quiet{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
    .quiet button{font-weight:500;font-size:13px}
    .said{box-sizing:border-box;margin:12px 0 4px;padding-top:10px;border-top:1px solid var(--line)}
    .said:empty{border-color:transparent}
    .aloud{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%)}
    .sim-controls .main,.sim-controls .main:enabled:hover{background:var(--sim-accent);color:var(--sim-on-accent);border-color:transparent}
  </style><main class="play"><div></div></main>`;
  const main = root.querySelector("main")!;
  const board = root.querySelector("div")!;
  const state = made("p", "state");
  const status = made("span");
  // Read out in one piece, once the opponent is done: what is shown step by step would be cut off.
  const aloud = made("p", "aloud");
  aloud.setAttribute("aria-live", "polite");
  const tally = made("small");
  state.append(status, tally);
  const controls = made("div");
  const said = made("p", "said");
  said.setAttribute("aria-live", "polite");
  main.append(state, controls, said, aloud);
  // A key held down presses once, and doesn't go on to the next decision.
  controls.addEventListener("keydown", (event) => event.repeat && event.key === "Enter" && event.preventDefault());
  let isBusy = false;
  let wasPicking = false;
  const leaving = () => (leave ? [button("Return to lesson", leave)] : []);

  /** The buttons are made anew: the keyboard goes on from the main one, never from Fold, or from the cards to choose, or the list of games it was on. */
  function offer(hadFocus: boolean, ...rows: HTMLElement[]) {
    controls.replaceChildren(...rows);
    if (hadFocus) controls.querySelector<HTMLElement>(wasPicking ? "select" : ".cards button, .main")?.focus({ preventScroll: true });
    // Once it has had this much to say, the coach keeps the room.
    said.style.minHeight = `${said.offsetHeight}px`;
  }
  const row = (className: string, ...elements: HTMLElement[]) => {
    const element = made("div", "sim-controls " + className);
    element.append(...elements);
    return element;
  };

  async function send(action: string, game?: unknown, more = {}) {
    if (isBusy) return;
    isBusy = true;
    const hadFocus = controls.contains(document.activeElement);
    wasPicking = document.activeElement instanceof HTMLSelectElement;
    for (const control of controls.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button,input,select")) control.disabled = true;
    try {
      const reply = (await app.ask({ action, ...(game ? { state: game } : {}), ...more })) as Reply | null;
      if (!reply) throw Error("This table can't be read any more.");
      // Drawn anew meanwhile, from what was kept before: that hand is the one that counts.
      if (!main.isConnected) return;
      app.keep({ game: reply.game }, reply.words);
      const news = await show(reply, action === "resume");
      if (!main.isConnected) return;
      tell(reply, hadFocus);
      aloud.textContent = [...news, status.textContent].join(" ");
    } catch (error) {
      if (!main.isConnected) return;
      status.textContent = (error as Error).message;
      offer(hadFocus, row("moves", button("Try again", () => void send(action, game, more), "main"), ...(action === "resume" && !leave ? [button("New table", () => void send("deal"))] : []), ...leaving()));
    } finally {
      isBusy = false;
    }
  }

  /** Plays out what has happened since the learner's last look, one step at a time, and gives it in words. */
  async function show(reply: Reply, isAtOnce: boolean): Promise<string[]> {
    const table = readTable(reply.block);
    if (table.drill) return [];
    const last = reply.steps - 1;
    const isStill = isAtOnce || matchMedia("(prefers-reduced-motion: reduce)").matches;
    said.textContent = reply.game.said ?? "";
    for (let step = isStill ? last : Math.min(reply.from, last); step <= last && main.isConnected; step++) {
      const { view, still } = presentation(table.hand, step, dark);
      board.innerHTML = leave ? still.svg : buttonAt(still.svg, reply.isButton);
      status.textContent = view.action === view.street ? view.street : view.action.replace(" · ", ": ");
      if (step < last) await new Promise((resolve) => setTimeout(resolve, STEP));
    }
    return table.hand.frames.slice(reply.from, reply.steps).flatMap(({ action, actor, street, board: cards }, i, all) =>
      actor === reply.names[1] ? [action.replace(" · ", " ") + "."] : action === street && cards.length > (all[i - 1]?.board.length ?? 0) ? [`${street}: ${cards.join(" ")}.`] : [],
    );
  }

  /** Another game comes with the next hand, or at once when nothing has been done in this one. */
  function picker(game: Reply["game"]) {
    const select = made("select");
    for (const [id, { title }] of Object.entries(GAMES)) select.append(new Option(title, id, false, id === game.game));
    select.onchange = () => void send("game", game, { value: select.value });
    const label = made("label", "", game.game === game.deal.game ? "Game" : "Next hand");
    label.append(select);
    return label;
  }
  /** In 2–7: which cards go. */
  function throws(cards: string[], news: string, game: Reply["game"]) {
    status.textContent = `${news ? news + " " : ""}Which cards do you throw away?`;
    const chosen = new Set<number>();
    const draw = button("Stand pat", () => void send("d" + [...chosen].sort().join(""), game), "main");
    const suits: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
    const places = cards.map((card, i) => {
      const element = button(card[0]! + suits[card[1]!]!, () => {
        if (!chosen.delete(i + 1)) chosen.add(i + 1);
        element.setAttribute("aria-pressed", String(chosen.has(i + 1)));
        draw.textContent = chosen.size ? `Draw ${chosen.size}` : "Stand pat";
      });
      element.setAttribute("aria-pressed", "false");
      return element;
    });
    return [row("moves cards", ...places), row("moves", draw)];
  }

  function tell(reply: Reply, hadFocus: boolean) {
    const { game, can, result, pot, top, made: hand, canTakeBack, throwing, news, all } = reply;
    tally.textContent = game.hands ? `${game.won > 0 ? "+" : game.won < 0 ? "−" : ""}${Math.abs(game.won)} chips · ${game.hands} ${game.hands === 1 ? "hand" : "hands"}` : "";
    const quiet = [row("quiet", ...(canTakeBack ? [button("Take back", () => void send("back", game))] : []), ...(leave ? leaving() : [picker(game)]))];
    if (throwing) return offer(hadFocus, ...throws(throwing, news, game), ...quiet);
    if (!can) {
      status.textContent = result;
      offer(hadFocus, row("moves", button(leave ? "Again, with other cards" : "Next hand", () => void send("next", game), "main")), ...quiet);
      return;
    }
    const { call, raise } = can;
    status.textContent = `Your move${leave ? ` as ${reply.names[0]}` : ""}${hand ? `, with ${hand}` : ""}.${news ? " " + news : ""}${call ? ` ${call} to call, ${pot} in the pot.` : ""}`;
    const move = (text: string, sent: string, className = "") => button(text, () => void send(sent, game), className);
    const moves = [...(call ? [move("Fold", "f")] : []), call ? move(`Call ${call}`, "c", "main") : move("Check", "k", "main")];
    if (!raise) return offer(hadFocus, row("moves", ...moves), ...quiet);
    let to = raise.min;
    const raising = button("", () => void send((top ? "r" : "b") + to, game));
    const slider = made("input");
    Object.assign(slider, { type: "range", min: String(raise.min), max: String(raise.max), step: "1" });
    slider.setAttribute("aria-label", top ? "Raise to" : "Bet");
    const set = (chips: number) => {
      to = Math.min(raise.max, Math.max(raise.min, chips));
      slider.value = String(to);
      raising.textContent = to === all ? `All in, ${to}` : `${top ? "Raise to" : "Bet"} ${to}`;
    };
    slider.oninput = () => set(slider.valueAsNumber);
    const part = (share: number) => () => set(top + Math.round(share * (pot + call)));
    set(raise.min);
    offer(
      hadFocus,
      row("moves", ...moves, raising),
      ...(raise.min < raise.max ? [row("sizes", slider, button("½ pot", part(0.5)), button("Pot", part(1)), ...(raise.max === all ? [button("All in", () => set(raise.max))] : []))] : []),
      ...quiet,
    );
  }

  // The first picture is there before the first answer.
  board.style.minHeight = "300px";
  const { action, state: kept, ...more } = first;
  void send(action, kept, more);
}
