import { deepControl } from "./deep.ts";
import { background } from "./background.ts";
import { controlStyles } from "@openmente/simulation-sdk/controls";
import { buildTable } from "./build-table.ts";
import { bin, button, cardsOf, made, row, SUITS } from "./dom.ts";
import { DEPTHS, GAMES, isStud, PLAIN, sizesOf, TIMES, type Stakes } from "./games.ts";
import { isOffered, levels, methods, type Level } from "./levels.ts";
import { history, type Finished, type Session } from "./history.ts";
import { replayTable } from "./lesson-table.ts";
import { draw } from "./motion.ts";
import type { practice } from "./practice.ts";
import { presentation, readTable, type Hand } from "./table.ts";
import { ME, standingOf, type Told, type Talker } from "./pointing.ts";
import { solveStats, solveSummary, type SolveStats } from "./solve-stats.ts";
import { theme } from "./theme.ts";

export type Reply = NonNullable<Awaited<ReturnType<typeof practice>>>;
export interface App {
  analyze?(data: unknown): Promise<unknown>;
  ask(data: unknown): Promise<unknown>;
  keep(state: unknown, words: string): void;
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
  tell?: (data: Told) => void;
  onTold?: (hear: (data: Told | null) => void) => void;
  talk?: Talker;
}
const STEP = 650;
const A_PAGE = 5;
const MOVES: Record<string, string> = { f: "fold", k: "check", c: "call", b: "bet ", r: "raise to " };
/** The coach's notes are kept short, for the tutor: `turn: r40, share 61%.` Here in words. */
const inWords = (decisions: string) =>
  decisions.replace(/\b(\w+): ([fkcbrd])(\d*),/g, (_, street: string, move: string, n: string) =>
    `${street === "pre" ? "Before the flop" : street[0]!.toUpperCase() + street.slice(1)}: ${move === "d" ? (n ? `draw ${n.length}` : "stand pat") : MOVES[move] + n},`);
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;
const COUNT = ["", "", "Two", "Three", "Four", "Five", "Six"] as const;

/** One for the page, however often the table is drawn: its changes wait for each other. */
let past: ReturnType<typeof history> | undefined;
const statsQueues = new WeakMap<object, ReturnType<typeof solveStats>>();

/** A table for two against the plugin's opponent. The worker holds the rules; this draws what it says and sends the moves. */
export function playTable(root: HTMLElement, dark: boolean, first: { action: string; [key: string]: unknown }, app: App, leave?: { text: string; act: () => void }, opened?: { session: string; page: number }) {
  root.innerHTML = `<style>
    ${theme(dark)}
    ${controlStyles}
    .opponent{margin-top:10px;font-size:13px}
    .opponent summary{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;cursor:pointer;list-style:none;padding:6px 10px;
      border-radius:10px;color:var(--sim-accent);background:var(--soft);font-weight:600;min-height:24px}
    .opponent summary::-webkit-details-marker{display:none}
    .opponent summary::after{content:"";width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-3px 3px 0 auto}
    .opponent[open] summary::after{transform:rotate(225deg);margin-top:3px}
    .opponent small{font-size:12px;font-weight:500}
    .opponent fieldset{padding:0;margin:8px 0;border:0;display:grid;gap:6px;grid-template-columns:repeat(auto-fit,minmax(min(100%,208px),1fr))}
    .opponent label{display:grid;grid-template-columns:auto 1fr;align-content:start;align-items:baseline;gap:1px 8px;border:1px solid var(--line);
      border-radius:10px;padding:9px;cursor:pointer}
    .opponent input{margin:0;accent-color:var(--sim-accent)}
    .opponent label:has(:checked){border-color:var(--sim-accent);background:var(--soft)}
    .opponent label small{grid-column:2;opacity:.85;font-weight:400}
    .opponent .solve-history{grid-column:1/-1;margin:2px 0 0;font-size:12px;opacity:.8}
    .opponent:not([hidden])+.state{margin-top:8px}
    .state{display:flex;gap:8px;align-items:baseline;margin:14px 0 0;font-weight:600;min-height:3em}
    .state small{margin-left:auto;font-weight:500;opacity:.8;white-space:nowrap}
    .moves,.sizes{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
    .moves{min-height:42px}
    .moves button{flex:1 1 90px;min-height:42px}
    .sizes>*{flex:1 1 60px}
    .sizes input[type=range]{flex:1 1 100%;margin:0}
    .quiet label,.panel label{display:flex;align-items:center;gap:6px;font-size:13px}
    .quiet select,.panel select{font:inherit;color:inherit;background:var(--soft);border:1px solid var(--line);border-radius:9px;min-height:36px;padding:4px 6px;max-width:100%}
    .cards button{flex:1 1 44px;font-size:16px;min-height:46px}
    .cards button[aria-pressed=true]{background:var(--soft);border-color:var(--sim-accent);opacity:.65;text-decoration:line-through}
    .play svg [data-k="seat0cards"] .discard-card{cursor:pointer;transition:filter .15s}
    .play svg [data-k="seat0cards"] .discard-card:hover,.play svg [data-k="seat0cards"] .discard-card:focus-visible{filter:drop-shadow(0 0 3px var(--sim-accent))}
    .draw-news{grid-column:1/-1;margin:6px 0 0;font-size:13px;font-weight:500;color:var(--sim-accent)}
    .quiet{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
    .quiet button{font-weight:500;font-size:13px}
    .said{box-sizing:border-box;margin:12px 0 4px;padding-top:10px;border-top:1px solid var(--line)}
    .said:empty{border-color:transparent}
    .aloud{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%)}
    .quiet button[aria-expanded=true]{background:var(--soft)}
    .panel{border-top:1px solid var(--line);margin-top:10px;padding:10px 0 4px;font-size:13px}
    .panel:empty{display:none}
    /* The room kept for the coach isn't left empty above an open panel. */
    .said:empty:has(+ .panel:not(:empty)){min-height:0!important;margin:0;padding:0;border:0}
    .panel p{margin:6px 0;opacity:.8}
    .panel ul{list-style:none;margin:4px 0;padding:0}
    .panel li{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--line);padding:6px 0}
    .panel li>span:first-child{flex:1 1 0;min-width:0}
    .panel li small{display:block;opacity:.75}
    .panel .card{white-space:nowrap;font-weight:600}
    .panel .red{color:${dark ? "#ff9aa5" : "#b81f3a"}}
    .panel .sim-controls{justify-content:flex-start;margin:4px 0}
    .panel .sim-controls button{font-size:13px;font-weight:500}
    .panel svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;vertical-align:-3px}
    .sim-controls .main,.sim-controls .main:enabled:hover{background:var(--sim-accent);color:var(--sim-on-accent);border-color:transparent}
  </style><main class="play"><div></div></main>`;
  const main = root.querySelector("main")!;
  const board = root.querySelector("div")!;
  const opponent = made("details","opponent");
  const summary = made("summary");
  const current = made("span");
  const method = made("small");
  method.setAttribute("role","status");
  summary.append(current,method);
  const options = made("fieldset");
  options.setAttribute("aria-label","Opponent difficulty");
  const descriptions: Record<Level,string> = {
    beginner: "Calls often and rarely raises.",
    standard: "Uses opening charts and estimates the value of each bet.",
    adaptive: "Exploits frequent folds, calls and bets across this session.",
    gto: "Samples local solver strategies. Limited bet sizes and estimated ranges. Uses a quick estimate if a solve fails.",
  };
  const notes = new Map<HTMLInputElement, HTMLElement>();
  const inputs = (Object.keys(levels) as Level[]).map(level => {
    const input = made("input");
    input.type = "radio";
    input.name = "difficulty";
    input.value = level;
    input.setAttribute("aria-label",levels[level]);
    input.setAttribute("aria-description", descriptions[level]);
    const label = made("label");
    const note = made("small","",descriptions[level]);
    notes.set(input, note);
    label.append(input,made("strong","",levels[level]),note);
    options.append(label);
    return input;
  });
  const historyLine = made("p","solve-history");
  historyLine.hidden = true;
  opponent.append(summary,options,historyLine);
  opponent.hidden = true;
  const state = made("p", "state");
  const status = made("span");
  // Read out in one piece, once the opponent is done: what is shown step by step would be cut off.
  const aloud = made("p", "aloud");
  aloud.setAttribute("aria-live", "polite");
  const tally = made("small");
  const newsLine = made("p", "draw-news");
  newsLine.setAttribute("aria-live", "polite");
  newsLine.hidden = true;
  state.append(status, tally);
  const controls = made("div");
  const said = made("p", "said");
  said.setAttribute("aria-live", "polite");
  const panel = made("section", "panel");
  main.append(opponent, state, newsLine, controls, said, panel, aloud);
  past ??= history(app);
  const hands = past;
  const queued = statsQueues.get(app);
  const stats = queued ?? solveStats(app);
  if (!queued) statsQueues.set(app, stats);
  let collected: SolveStats | undefined;
  let isOpen: "" | "stakes" | "hands" = opened ? "hands" : "";
  /** The session looked at, and how far down its hands; and whether to remove it is being asked. */
  let looked = { session: "", page: 0, ...opened, isAsked: false };
  // A key held down presses once, and doesn't go on to the next decision.
  main.addEventListener("keydown", (event) => event.repeat && (event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement && event.preventDefault());
  const analyze = background(app.ask);
  let deepRow: HTMLElement | undefined;
  let isBusy = false;
  let isAnimating = false;
  let discardRestore: (() => void) | undefined;
  let wasPicking = false;
  let shown: { level: Level; game: Reply["game"] } | undefined;
  let live: { hand: Hand; step: number } | undefined;
  let pointed: string[] = [];
  const redrawLive = (): void => {
    if (!live || !main.isConnected) return;
    const { view, still } = presentation(live.hand, live.step, dark, pointed);
    draw(board, still.svg, true);
    status.textContent = view.action === view.street ? view.street : view.action.replace(" · ", ": ");
    discardRestore?.();
  };
  app.onTold?.((told) => {
    if (!main.isConnected || !live) return;
    const at = standingOf(live.hand);
    if (told && "who" in told) app.tell?.({ live: at, by: ME });
    else if (told && "show" in told && told.at === at) {
      pointed = told.show;
      redrawLive();
    }
  });
  const leaving = () => (leave ? [button(leave.text, leave.act)] : []);

  /** The buttons are made anew: the keyboard goes on from the main one, never from Fold, or from the cards to choose, or the list of games it was on. */
  function offer(hadFocus: boolean, ...rows: HTMLElement[]) {
    controls.replaceChildren(...rows);
    if (hadFocus) controls.querySelector<HTMLElement>(wasPicking ? "select" : ".cards button, .main")?.focus({ preventScroll: true });
    // Once it has had this much to say, the coach keeps the room.
    said.style.minHeight = `${said.offsetHeight}px`;
  }

  /** A setting the game being played, or one with so many players, doesn't have. */
  const isOut = ({ value }: HTMLInputElement, { deal, players }: Reply["game"]) =>
    !isOffered(value as Level, deal.game) || (value === "gto" && Math.max(deal.players ?? 2, players ?? 2) > 2);
  function renderHistory() {
    const level = inputs.find((input) => input.checked)?.value;
    const summary = level === "gto" && shown?.game.deal.game === "holdem" && collected ? solveSummary(collected) : null;
    historyLine.hidden = !summary;
    if (!summary) return;
    historyLine.textContent = summary.text;
    historyLine.title = summary.detail;
  }
  void stats.load().then((next) => {
    collected = next;
    if (main.isConnected) renderHistory();
  }).catch(() => {});

  async function send(action: string, game?: unknown, more = {}, force = false) {
    if (isBusy || (isAnimating && !force)) return;
    isBusy = true;
    // Detach before the worker returns: the old controls can otherwise
    // outlive the next save while its actions are being animated.
    deepRow?.remove();
    deepRow = undefined;
    analyze(main, "", -1, "", () => {});
    const hadFocus = controls.contains(document.activeElement);
    wasPicking = hadFocus && document.activeElement instanceof HTMLSelectElement;
    const selected = options.contains(document.activeElement) ? document.activeElement as HTMLInputElement : undefined;
    const thinking = action !== "level" && inputs.some(i => i.checked && !i.disabled && i.value === "gto")
      ? setTimeout(() => { method.textContent = "Thinking…"; }, 300) : undefined;
    const chosen = panel.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    for (const control of main.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>("button,input,select")) control.disabled = true;
    try {
      const reply = (await app.ask({ action, ...(game ? { state: game } : {}), ...more })) as Reply | null;
      if (!reply) throw Error("This table can't be read any more.");
      // Drawn anew meanwhile, from what was kept before: that hand is the one that counts.
      if (!main.isConnected) return;
      const keep = (words: string) => app.keep({ game: reply.game }, words);
      keep(reply.words);
      if (!reply.result && reply.game.deal.game === "holdem" && (reply.game.deal.players ?? 2) === 2) analyze(main, reply.block, -1, reply.words, keep);
      // A hand is kept once it is over, before it is played out, and not when a move of it is taken back. Playing on from a lesson isn't a session.
      if (!leave && action !== "level" && (reply.finished ? action !== "resume" : action === "back")) void hands.keep(reply.game.session, reply.game.dealt, reply.finished).catch(() => {});
      if (reply.solve?.length) {
        void stats.add(reply.solve).then((next) => {
          collected = next;
          if (main.isConnected) renderHistory();
        }).catch(() => {});
      }
      const news = await show(reply, action === "resume" || action === "level");
      if (!main.isConnected) return;
      clearTimeout(thinking);
      tell(reply, hadFocus);
      if (selected && opponent.open) selected.focus({preventScroll:true});
      if (!leave && !reply.result) {
        deepRow = deepControl(app.analyze, reply.block, reply.words, keep, () => analyze(main, "", -1, "", () => {}));
        if (deepRow) controls.append(deepRow);
      }
      if (chosen) panel.querySelector<HTMLElement>(`[data-key="${chosen}"]`)?.focus({ preventScroll: true });
      // Back from a replay, whose button is gone.
      if (opened && action === "resume") controls.querySelector<HTMLElement>("[aria-expanded=true]")?.focus({ preventScroll: true });
      aloud.textContent = [...news, status.textContent].join(" ");
    } catch (error) {
      if (!main.isConnected) return;
      opponent.open = false;
      method.textContent = "";
      if (shown) {
        for (const input of inputs) {
          input.disabled = isOut(input, shown.game);
          input.checked = input.value === shown.level;
        }
      }
      status.textContent = (error as Error).message;
      offer(hadFocus || !!selected, row("moves", button("Try again", () => void send(action, game, more), "main"), ...(action === "resume" && !leave ? [button("New table", () => void send("deal"))] : []), ...leaving()));
    } finally {
      clearTimeout(thinking);
      isBusy = false;
    }
  }

  /** Plays out what has happened since the learner's last look, one step at a time, and gives it in words. */
  async function show(reply: Reply, isAtOnce: boolean): Promise<string[]> {
    const table = readTable(reply.block);
    if (table.drill) return [];
    const last = reply.steps - 1;
    const isStill = isAtOnce || matchMedia("(prefers-reduced-motion: reduce)").matches;
    pointed = [];
    said.textContent = reply.game.said ?? "";
    for (let step = isStill ? last : Math.min(reply.from, last); step <= last && main.isConnected; step++) {
      const { view, still } = presentation(table.hand, step, dark, step === last ? pointed : []);
      const moves = draw(board, still.svg, isStill);
      status.textContent = view.action === view.street ? view.street : view.action.replace(" · ", ": ");
      if (step < last) await new Promise((resolve) => setTimeout(resolve, Math.max(STEP, moves + 200)));
    }
    live = { hand: table.hand, step: last };
    if (main.isConnected) app.tell?.({ live: standingOf(table.hand), by: ME });
    return table.hand.frames.slice(reply.from, reply.steps).flatMap(({ action, actor, street, board: cards }, i, all) =>
      actor !== undefined && actor !== reply.names[0]
        ? [action.replace(" · ", " ") + "."]
        : action === street && cards.length > (all[i - 1]?.board.length ?? 0)
          ? [`${street}: ${cards.join(" ")}.`]
          : [],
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
  const opener = (name: "stakes" | "hands", text: string, game: Reply["game"]) => {
    const element = button(text, () => {
      isOpen = isOpen === name ? "" : name;
      looked = { session: "", page: 0, isAsked: false };
      for (const each of controls.querySelectorAll("[aria-expanded]")) each.setAttribute("aria-expanded", String(each === element && isOpen === name));
      void unfold(game);
    });
    element.setAttribute("aria-expanded", String(isOpen === name));
    return element;
  };
  async function unfold(game: Reply["game"]) {
    if (isOpen === "stakes") return panel.replaceChildren(...stakes(game));
    if (!isOpen) return panel.replaceChildren();
    try {
      const sessions = await hands.sessions();
      if (isOpen === "hands" && main.isConnected) panel.replaceChildren(...handList(sessions, game));
    } catch {
      panel.replaceChildren(made("p", "", "Your hands couldn't be read. Open this again to try once more."));
    }
  }
  function choice(label: string, key: string, options: [text: string, value: number][], now: number, chose: (value: number) => void) {
    const select = made("select");
    for (const [text, value] of options) select.append(new Option(text, String(value), false, value === now));
    select.dataset.key = key;
    select.onchange = () => chose(Number(select.value));
    const element = made("label", "", label);
    element.append(select);
    return element;
  }
  function stakes(game: Reply["game"]): HTMLElement[] {
    const { limit } = GAMES[game.game];
    const now = game.stakes ?? PLAIN;
    const depth = limit === "fixed" ? Math.max(1, now.depth) : now.depth;
    const change = (more: Partial<Stakes>) => void send("stakes", game, { value: { ...now, depth, ...more } });
    const sizes = TIMES.map((times): [string, number] => {
      const { forced, bets } = sizesOf(game.game, { times, depth: 1 });
      return [bets ? `${bets[0]} and ${bets.at(-1)}${isStud(game.game) ? `, antes ${forced[0]}` : `, blinds ${forced.join(" and ")}`}` : forced.join(" and "), times];
    });
    const chips = DEPTHS.filter((each) => limit !== "fixed" || each >= 1).map((each): [string, number] => {
      const { stack, forced, bets } = sizesOf(game.game, { times: now.times, depth: each });
      return [`${stack} chips, ${stack / (bets?.[0] ?? forced[1])} ${bets ? "small bets" : "big blinds"}`, each];
    });
    const isLater = JSON.stringify(game.stakes) !== JSON.stringify(game.deal.stakes);
    const anew = button("New session", () => void send("new", game));
    anew.dataset.key = "new";
    return [
      row("", choice(limit === "fixed" ? "Bets" : "Blinds", "times", sizes, now.times, (times) => change({ times }))),
      row("", choice("Each starts with", "depth", chips, depth, (each) => change({ depth: each }))),
      ...(isLater ? [made("p", "", "These come with the next hand.")] : []),
      row("", anew),
      made("p", "", "The count starts again. The hands you played stay under Hands."),
    ];
  }
  function handList(sessions: Session[], game: Reply["game"]): HTMLElement[] {
    const session = sessions.find(({ id }) => id === (looked.session || game.session)) ?? (looked.session ? sessions[0] : undefined);
    const again = () => panel.replaceChildren(...handList(sessions, game));
    const when = (at: string) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const total = (all: Finished[]) => all.reduce((sum, { net, isTaken }) => sum + (isTaken ? 0 : net), 0);
    const about = ({ id, at, hands: all }: Session) => `${id === game.session ? "This session" : when(at)}, ${all.length} ${all.length === 1 ? "hand" : "hands"}, ${signed(total(all))}`;
    const options = sessions.map((each, i): [string, number] => [about(each), i]);
    if (!sessions.some(({ id }) => id === game.session)) options.unshift(["This session, no hands yet", -1]);
    const pick = choice("Session", "session", options, session ? sessions.indexOf(session) : -1, (i) => {
      looked = { session: sessions[i]?.id ?? "", page: 0, isAsked: false };
      again();
      panel.querySelector<HTMLElement>("[data-key=session]")?.focus({ preventScroll: true });
    });
    if (!session) return [row("", pick), made("p", "", "A hand is kept here once it is over.")];
    const { page } = looked;
    const list = made("ul");
    for (const hand of session.hands.slice(page * A_PAGE, (page + 1) * A_PAGE)) {
      const parts = hand.code.split(";");
      const id = parts[0] ?? "";
      const multi = /^holdem([3-6])$/.exec(id);
      const players = multi ? Number(multi[1]) : 0;
      const yours = parts[players ? 3 : 2] ?? "";
      const streets = parts.slice(players ? 3 + players : 4);
      const board = streets.flatMap((street) => (/^(?:[2-9TJQKA][cdhs])+\//.test(street) ? street.split("/")[0]! : [])).join("");
      const item = made("li");
      const what = made("span");
      const title = id === "holdem" ? "" : players ? ` · ${COUNT[players]}-handed Hold’em` : ` · ${GAMES[id as keyof typeof GAMES]?.title ?? id}`;
      what.append(...cardsOf(yours), ...(board ? ["on ", ...cardsOf(board)] : []), made("small", "", `Hand ${hand.n}${title}${hand.isTaken ? " · a move taken back, not counted" : ""}`));
      const look = button("Replay", () => replayHand(hand, game));
      look.setAttribute("aria-label", `Replay hand ${hand.n}`);
      const play = made("span", "sim-controls");
      play.append(look);
      item.append(what, made("strong", "", signed(hand.net)), play);
      list.append(item);
    }
    const pages = Math.ceil(session.hands.length / A_PAGE);
    const turn = (text: string, to: number) => {
      const element = button(text, () => {
        looked.page = to;
        again();
        const [same, other] = [text, text === "Newer" ? "Older" : "Newer"].map((name) => panel.querySelector<HTMLButtonElement>(`[data-key=${name}]`));
        (same!.disabled ? other : same)!.focus({ preventScroll: true });
      });
      element.dataset.key = text;
      element.disabled = to < 0 || to >= pages;
      return element;
    };
    const ask = (isAsked: boolean) => () => {
      looked.isAsked = isAsked;
      again();
      panel.querySelector<HTMLElement>("[data-key=remove]")?.focus({ preventScroll: true });
    };
    const remove = bin("Remove this session's hands", ask(true));
    remove.dataset.key = "remove";
    const keepIt = button("Keep them", ask(false));
    keepIt.dataset.key = "remove";
    const acts = looked.isAsked
      ? [made("span", "", "Remove these hands for good?"), button("Remove", () => void hands.remove(session.id).then(() => {
        looked = { session: "", page: 0, isAsked: false };
        return unfold(game);
      }).then(() => panel.querySelector<HTMLElement>("[data-key=session]")?.focus({ preventScroll: true }), () => panel.replaceChildren(made("p", "", "These hands couldn't be removed. Open this again to try once more.")))), keepIt]
      : [...(pages > 1 ? [turn("Newer", page - 1), made("span", "", `${page + 1} of ${pages}`), turn("Older", page + 1)] : []), remove];
    return [row("", pick), list, row("", ...acts)];
  }
  /** A hand that is over, step by step in the table's place, with what the coach noted. */
  function replayHand({ n, code, net, decisions }: Finished, game: Reply["game"]) {
    const table = readTable(`kind: poker.table\ntitle: Hand ${n}, ${signed(net)}\nhand: ${code}`);
    if (table.drill) return;
    const { hand } = table;
    const keep = (_: unknown, words: string) => app.keep({ game }, `The learner looks back at hand ${n} of their practice, ${signed(net)}. To show it, the whole figure is two rows: kind: poker.table and then hand: ${code} The coach noted: ${decisions} The step shown: ${words}`.slice(0, 2000));
    const back = button("Back to the table", () => playTable(root, dark, { action: "resume", state: game }, app, undefined, { session: looked.session, page: looked.page }));
    replayTable(root, hand, dark, false, undefined, keep, undefined, [...(decisions ? [made("p", "", `What the coach noted. ${inWords(decisions)}`)] : []), row("", back)], app.tell && app.onTold ? { tell: app.tell, onTold: app.onTold } : undefined);
    keep(undefined, presentation(hand, 0).still.words);
    back.focus({ preventScroll: true });
  }
  /** A hand seen somewhere is built in the table's place. The game that was on is kept meanwhile, and come back to. */
  function builder(game: Reply["game"]) {
    const keep = (words: string) => app.keep({ game }, words);
    const again = () => playTable(root, dark, { action: "resume", state: game }, app);
    buildTable(root, dark, { ask: app.ask, ...(app.analyze ? { analyze: app.analyze } : {}), record: app.record, records: app.records, say: keep, ...(app.tell && app.onTold ? { talk: { tell: app.tell, onTold: app.onTold } } : {}) }, again, (block, step, act) =>
      playTable(root, dark, { action: "from", block, step }, { ...app, keep: (_, words) => keep(words) }, { text: "Back to the hand", act }));
  }
  /** In 2–7: cards on the table (and the button row) choose what to throw away. */
  function throws(cards: string[], news: string, game: Reply["game"]) {
    const question = "Which cards do you throw away?";
    status.textContent = question;
    const chosen = new Set<number>();
    let isLeaving = false;
    const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cardEls: SVGGElement[] = [];
    let states: { base: string; y: number; opacity: number; raf: number }[] = [];
    const face = (card: string) => card[0]! + SUITS[card[1]!]!;
    const buttons: HTMLButtonElement[] = [];
    let draw: HTMLButtonElement;

    const apply = (index: number) => {
      const el = cardEls[index], st = states[index];
      if (!el || !st) return;
      el.setAttribute("transform", `translate(0 ${st.y.toFixed(2)}) ${st.base}`);
      el.style.opacity = st.opacity === 1 ? "" : String(st.opacity);
    };
    const slide = (index: number, y: number, opacity: number, duration = 170): Promise<void> => {
      const st = states[index];
      if (!st || !cardEls[index]) return Promise.resolve();
      if (st.raf) cancelAnimationFrame(st.raf);
      if (isStill() || duration <= 0) {
        st.y = y; st.opacity = opacity; apply(index); return Promise.resolve();
      }
      const fromY = st.y, fromOpacity = st.opacity, started = performance.now();
      return new Promise((resolve) => {
        const step = (now: number) => {
          const part = Math.min(1, (now - started) / duration);
          st.y = fromY + (y - fromY) * part;
          st.opacity = fromOpacity + (opacity - fromOpacity) * part;
          apply(index);
          if (part < 1) st.raf = requestAnimationFrame(step);
          else { st.raf = 0; resolve(); }
        };
        st.raf = requestAnimationFrame(step);
      });
    };
    function toggle(place: number) {
      if (isLeaving) return;
      const index = place - 1;
      const selected = !chosen.has(place);
      if (selected) chosen.add(place); else chosen.delete(place);
      buttons[index]?.setAttribute("aria-pressed", String(selected));
      cardEls[index]?.setAttribute("aria-pressed", String(selected));
      void slide(index, selected ? -26 : 0, 1);
      if (draw) draw.textContent = chosen.size ? `Draw ${chosen.size}` : "Stand pat";
    }
    draw = button("Stand pat", () => undefined, "main");
    const places = cards.map((card, i) => {
      const element = button(face(card), () => toggle(i + 1));
      element.setAttribute("aria-pressed", "false");
      buttons[i] = element;
      return element;
    });
    const attach = () => {
      cardEls = [...board.querySelectorAll<SVGGElement>('[data-k="seat0cards"] > g > g')];
      states = cards.map((_, i) => ({ base: cardEls[i]?.getAttribute("transform") ?? "", y: chosen.has(i + 1) ? -26 : 0, opacity: 1, raf: 0 }));
      cardEls.forEach((el, index) => {
        el.classList.add("discard-card");
        el.setAttribute("role", "button");
        el.setAttribute("tabindex", isLeaving ? "-1" : "0");
        el.setAttribute("aria-pressed", String(chosen.has(index + 1)));
        el.setAttribute("aria-label", `Throw away ${face(cards[index]!)}`);
        el.addEventListener("click", () => toggle(index + 1));
        el.addEventListener("keydown", (event) => {
          if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          toggle(index + 1);
        });
        apply(index);
      });
    };
    attach();
    discardRestore = () => {
      attach();
      status.textContent = question;
    };
    draw.onclick = async () => {
      if (isLeaving || isBusy) return;
      isLeaving = true;
      isAnimating = true;
      cardEls.forEach((el) => el.setAttribute("tabindex", "-1"));
      await Promise.all([...chosen].map((place) => slide(place - 1, -78, 0, 240)));
      isAnimating = false;
      if (main.isConnected) void send("d" + [...chosen].sort().join(""), game, {}, true);
    };
    return [row("moves cards", ...places), row("moves", draw)];
  }

  function tell(reply: Reply, hadFocus: boolean) {
    const { game, can, result, pot, top, made: hand, canTakeBack, throwing, news, all, note } = reply;
    discardRestore = undefined;
    newsLine.textContent = news;
    newsLine.hidden = !news;
    opponent.hidden = false;
    const isHoldem = game.deal.game === "holdem";
    const three = (game.deal.players ?? 2) > 2;
    const threePlayers = three || (game.players ?? 2) > 2;
    const level = game.level ?? "standard";
    shown = { level, game };
    current.textContent = "Opponent · " + levels[(three && level === "gto") || !isOffered(level, game.deal.game) ? "standard" : level];
    const samples = game.reads ? game.reads.pre.leads + game.reads.pre.faced + game.reads.post.leads + game.reads.post.faced : 0;
    const count = game.deal.players ?? 2;
    method.textContent = level === "adaptive" && isOffered(level, game.deal.game)
      ? samples ? `${samples} ${samples === 1 ? "move" : "moves"} observed` : "Learning"
      : game.method ? methods[game.method] : three ? `${COUNT[count] ?? count} players` : "";
    for (const input of inputs) {
      const cannot = isOut(input, game);
      input.disabled = cannot;
      input.checked = input.value === level;
      input.title = !cannot ? "" : isHoldem ? "GTO study isn't available with more than two players." : input.value === "gto" ? "GTO study is for Hold’em only." : "Adaptive doesn’t play Omaha Hi/Lo.";
      const about = cannot
        ? isHoldem ? "Not available with more than two players. Opponents use the quick estimate." : input.value === "gto" ? "For Hold’em only. The opponent plays as in Standard." : "Not for Omaha Hi/Lo. The opponent plays as in Standard."
        : input.value === "standard" && !isHoldem
          ? game.deal.game === "omaha8" ? "Goes by its share of the pot and the price, and bluffs now and then." : "Plays each hand out ahead, counting later bets, folds and bluffs."
          : descriptions[input.value as Level];
      input.setAttribute("aria-description", about);
      const note = notes.get(input);
      if (note) note.textContent = about;
      input.onchange = () => void send("level", game, { value: input.value });
    }
    renderHistory();
    tally.textContent = game.hands ? `${signed(game.won)} chips · ${game.hands} ${game.hands === 1 ? "hand" : "hands"}` : "";
    const players = !leave && game.game === "holdem"
      ? [choice("Players", "players", [2, 3, 4, 5, 6].map((n): [string, number] => [`${n} players`, n]), game.players ?? 2, (n) => void send("players", game, { value: n }))]
      : [];
    const quiet = [row("quiet", ...(canTakeBack ? [button("Take back", () => void send("back", game))] : []), ...(leave ? leaving() : [picker(game), ...players, opener("stakes", "Stakes", game), opener("hands", "Hands", game), button("Build a hand", () => builder(game))]))];
    void unfold(game);
    if (throwing) return offer(hadFocus, ...throws(throwing, news, game), ...quiet);
    if (!can) {
      status.textContent = result;
      offer(hadFocus, row("moves", button(leave ? "Again, with other cards" : "Next hand", () => void send("next", game), "main")), ...quiet);
      return;
    }
    const { call, raise } = can;
    status.textContent = `Your move${leave ? ` as ${reply.names[0]}` : ""}${hand ? `, with ${hand}` : ""}.${call ? ` ${call} to call, ${pot} in the pot.` : ""}${note ? ` ${note}` : ""}`;
    const move = (text: string, sent: string, className = "") => button(text, () => void send(sent, game), className);
    const moves = [...(call ? [move("Fold", "f")] : []), call ? move(`Call ${call}`, "c", "main") : move("Check", "k", "main")];
    if (!raise) return offer(hadFocus, row("moves", ...moves), ...quiet);
    let to = raise.min;
    const raising = button("", () => void send((top ? "r" : "b") + to, game));
    const slider = made("input");
    Object.assign(slider, { type: "range", min: String(raise.min), max: String(raise.max), step: String(sizesOf(game.deal.game, game.deal.stakes).forced[0]) });
    slider.setAttribute("aria-label", top ? "Raise to" : "Bet");
    const set = (chips: number) => {
      to = Math.min(raise.max, Math.max(raise.min, chips));
      slider.value = String(to);
      slider.setAttribute("aria-valuetext", `${to} chips`);
      raising.textContent = to === all ? `All in, ${to}` : `${top ? "Raise to" : "Bet"} ${to}`;
    };
    // The last step may fall short of the most that can be bet: the end of the slider is all of it.
    slider.oninput = () => set(slider.valueAsNumber + Number(slider.step) > raise.max ? raise.max : slider.valueAsNumber);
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
