import { lesson, promptFor } from "./questions.ts";
import { outcome, undo, pack, unpack, matchOf, type Match } from "./match.ts";
import { turn } from "./rules.ts";
import { draw, describe, blockOf } from "./board.ts";
import { group, current, at, play, read, ended, type Game } from "./rules.ts";

interface Shown {
  block: string;
  dark: boolean;
  graded: boolean;
  started?: boolean;
  kept: unknown;
}
declare const openmente: {
  record(id: string, data: unknown): void;
  records(): Promise<{ id: string; at: string; data: unknown }[]>;
  onTutor(fn: (event: string) => void): void;
  onShow(fn: (root: HTMLElement, shown: Shown) => void): void;
  keep(state: unknown, words: string): void;
  tell(data: unknown): void;
  onTold(handler: (data: unknown) => void): void;
  ask(data: unknown): Promise<unknown>;
};

openmente.onShow((root, shown) => {
  const { game: original, question } = lesson(shown.block);
  let asking = !!question && !shown.graded;
  let line = original,
    index = line.moves.length;
  let match: Match | null = null,
    pending = false,
    epoch = 0,
    review = false;
  function restore(value: unknown, archive = false) {
    const data = value as { block?: string; position?: unknown; index: number; match?: unknown; review?: boolean };
    if (!data || shown.graded) return;
    try {
      const g = data.position ? unpack(data.position) : read(data.block!);
      if (!Number.isInteger(data.index) || data.index < 0 || data.index > g.moves.length) return;
      match = matchOf(data.match, g);
      line = g;
      index = data.index;
      review = !!data.review || !!outcome(g, match);
      if (archive && review) index = 0;
      else if (match && !review) index = g.moves.length;
    } catch {
      /* Ignore invalid or obsolete saves. */
    }
  }
  if (!question || (!shown.graded && (shown.kept as { match?: unknown })?.match)) {
    restore(shown.kept);
    if (match) asking = false;
  }
  root.innerHTML = `<style>
    main{max-width:480px;margin:auto;font:14px/1.45 system-ui;color-scheme:${shown.dark ? "dark" : "light"};color:${shown.dark ? "#e3ecf7" : "#233244"}}
    svg{width:100%;height:auto;display:block;cursor:crosshair}
    nav,form,section{display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:center;margin:6px 0}
    button,input,select{font:inherit;color:inherit;border:1px solid #82919480;background:transparent;border-radius:8px;padding:7px 10px;min-height:36px;box-sizing:border-box}
    button{cursor:pointer}button:hover{background:#69998e26}button:disabled{opacity:.45;cursor:auto}
    input{width:5em;text-transform:uppercase}output,header{display:block;text-align:center;min-height:2.9em}
    [hidden]{display:none}
  </style><main><header></header><div></div><nav></nav><form><input aria-label="Intersection" maxlength="4" placeholder="D4" autocomplete="off"></form><section></section><output aria-live="polite"></output></main>`;
  const board = root.querySelector("div")!,
    nav = root.querySelector("nav")!,
    form = root.querySelector("form")!;
  const input = root.querySelector("input")!,
    message = root.querySelector("output")!;
  function button(parent: HTMLElement, name: string, click: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.onclick = click;
    parent.append(b);
    return b;
  }
  const settings = root.querySelector("section")!;
  const actions = document.createElement("section");
  settings.after(actions);
  function select(label: string, options: string[]) {
    const el = document.createElement("select");
    el.setAttribute("aria-label", label);
    for (const option of options) el.add(new Option(option, option));
    settings.append(el);
    return el;
  }
  const side = select("Your color", ["Black", "White"]);
  const size = select("Board size", ["9", "13", "19"]);
  size.value = String(line.size);
  const level = select("Strength", ["Easy", "Medium", "Strong"]);
  level.selectedIndex = 1;
  const start = button(settings, shown.started ? "Play Go" : "Play from here", () => {
    line = shown.started ? read("kind: go.board\nsize: " + size.value) : at(line, index);
    index = line.moves.length;
    review = false;
    inspect = false;
    match = {
      id: "go-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), (v) => v.toString(16).padStart(2, "0")).join(""),
      side: side.value === "White" ? "white" : "black",
      level: [8, 24, 64][level.selectedIndex]!,
      from: index,
      resigned: false,
      helped: false,
    };
    update();
  });
  size.hidden = !shown.started;
  const retry = button(actions, "Retry", () => update());
  const take = button(actions, "Take back", () => {
    if (!match) return;
    const previous = undo(line, match);
    if (previous) {
      line = previous;
      index = line.moves.length;
      update();
    }
  });
  button(actions, "Resign", () => {
    if (match) {
      match.resigned = true;
      update();
    }
  });
  button(actions, "Study both sides", () => {
    match = null;
    update();
    void games();
  });
  const history = document.createElement("select");
  history.setAttribute("aria-label", "Your games");
  settings.append(history);
  history.hidden = true;
  async function games() {
    try {
      const entries = await openmente.records();
      history.replaceChildren(new Option("Your games", ""));
      const records = entries.filter((r) => r.id.startsWith("go-"));
      records.forEach((r, i) =>
        history.add(
          new Option(
            ((r.data as { review?: boolean })?.review ? "Review " : "Resume ") +
              (records.length - i) +
              " · " +
              new Date(r.at).toLocaleDateString(),
            String(i),
          ),
        ),
      );
      history.hidden = !records.length;
      history.onchange = () => {
        if (history.value === "") return;
        restore(records[Number(history.value)]?.data, true);
        history.value = "";
        update();
      };
    } catch {
      history.hidden = true;
    }
  }
  if (!shown.graded) void games();
  if (shown.started)
    openmente.onTutor((event) => {
      if (event === "answered" && match && !review && !outcome(line, match)) {
        match.helped = true;
        saveState();
      }
    });
  function saveState() {
    const g = at(line, index);
    const data = { position: pack(line), index, match, review: review || !!outcome(line, match) };
    const words =
      (match ? "Learner plays " + match.side + ". " : "") +
      describe(g) +
      " " +
      (index === line.moves.length ? outcome(g, match) : "");
    const context = " Go[" + identity(g).replaceAll("\n", "|") + "]";
    openmente.keep(
      data,
      words + (words.length + context.length <= 2000 ? context : " Long game. Recent moves " + g.moves.slice(-16).join(" ")),
    );
    if (match && !review) {
      openmente.record(match.id, data);
      if (data.review) {
        review = true;
        void games();
      }
    }
  }
  async function opponent(token: number) {
    try {
      const reply = await openmente.ask({ position: pack(line), level: match!.level });
      if (token !== epoch) return;
      if (typeof reply !== "string") throw Error();
      line = play(line, reply);
      index++;
      update();
    } catch (error) {
      if (token !== epoch) return;
      pending = false;
      retry.hidden = false;
      message.textContent = (error as Error)?.message || "KataGo unavailable. Retry or study both sides.";
    }
  }
  const prev = button(nav, "Back", () => {
    index--;
    update();
  });
  const next = button(nav, "Next", () => {
    index++;
    update();
  });
  button(nav, "Replay", () => {
    index = 0;
    update();
  });
  button(nav, "Original", () => {
    match = null;
    asking = !!question && !shown.graded;
    review = false;
    line = original;
    index = line.moves.length;
    update();
  });
  const submit = () => move(input.value.trim().toUpperCase());
  button(form, "Play", submit);
  const pass = button(form, "Pass", () => {
    inspect = false;
    study.setAttribute("aria-pressed", "false");
    move("PASS");
  });
  async function attempt(p: string) {
    if (!question) return;
    let after: Game;
    try {
      after = play(original, p);
    } catch (e) {
      message.textContent = (e as Error).message;
      return;
    }
    pending = true;
    const token = ++epoch;
    message.textContent = "Checking " + p + "…";
    try {
      const result = await openmente.ask({ lesson: shown.block, move: p });
      if (token !== epoch) return;
      if (result === null) {
        message.textContent = "No clear comparison. Try another move or explore the board.";
        return;
      }
      if (result !== true) {
        message.textContent =
          question.kind === "best" ? "KataGo found a stronger line. Try again." : "Try again. " + promptFor(question);
        return;
      }
      asking = false;
      line = after;
      index = line.moves.length;
      input.value = "";
      update();
      message.textContent =
        question.kind === "capture"
          ? "Correct. The group lost its last liberty."
          : question.kind === "escape"
            ? "Correct. The group now has at least two liberties."
            : "KataGo supports this continuation.";
    } catch (e) {
      if (token === epoch) message.textContent = (e as Error).message;
    } finally {
      if (token === epoch) pending = false;
    }
  }
  const explore = button(form, "Explore", () => {
    asking = false;
    update();
  });
  function move(p: string) {
    if (
      shown.graded ||
      pending ||
      (match?.resigned && index === line.moves.length) ||
      (match && !review && turn(line) !== match.side)
    )
      return;
    if (asking) {
      void attempt(p);
      return;
    }
    if (inspect) {
      if (!current(at(line, index)).has(p)) {
        message.textContent = "Choose a stone.";
        return;
      }
      inspect = false;
      study.setAttribute("aria-pressed", "false");
      const liberties = [...group(line.size, current(at(line, index)), p).liberties];
      update(false, liberties);
      message.textContent = p + " · " + liberties.length + " liberties";
      return;
    }
    try {
      line = play(at(line, index), p);
      if (review) {
        match = null;
        review = false;
      }
      index++;
      input.value = "";
      update();
    } catch (e) {
      message.textContent = (e as Error).message;
    }
  }
  input.onkeydown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    submit();
  };
  let inspect = false;
  const study = button(form, "Liberties", () => {
    inspect = !inspect;
    study.setAttribute("aria-pressed", String(inspect));
    message.textContent = inspect ? "Choose a stone to see its liberties." : "Choose a move.";
  });
  function identity(g: Game) {
    return blockOf({ ...g, mark: [] });
  }
  if (!shown.graded && !question)
    openmente.onTold((data) => {
      const note = data as { position?: unknown; mark?: unknown } | null;
      const g = at(line, index);
      if (note?.position !== identity(g) || typeof note.mark !== "string") return;
      try {
        const marks = read(note.position + "\nmark: " + note.mark).mark;
        update(false, marks);
      } catch {}
    });
  function update(save = true, highlights?: string[]) {
    const g: Game = at(line, index),
      last = g.moves.at(-1);
    const result = draw(g, shown.dark, highlights ?? (g.mark.length ? g.mark : last && last !== "PASS" ? [last] : []));
    board.innerHTML = result.svg;
    const svg = board.querySelector("svg")!;
    if (!shown.graded)
      svg.onclick = (e) => {
        const matrix = svg.getScreenCTM();
        if (!matrix) return;
        const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
        for (const [p, r] of Object.entries(result.places ?? {})) {
          if (point.x >= r.x && point.x < r.x + r.w && point.y >= r.y && point.y < r.y + r.h) {
            move(p);
            break;
          }
        }
      };
    if (highlights) return;
    const resultText = outcome(g, index === line.moves.length ? match : null);
    const active = !!match && !review && !resultText;
    const token = ++epoch;
    pending = active && turn(g) !== match?.side;
    settings.hidden = shown.graded || active || asking;
    study.hidden = asking;
    explore.hidden = !asking;
    actions.hidden = !active;
    nav.hidden = active || asking;
    retry.hidden = true;
    take.disabled = !match || !undo(line, match);
    prev.disabled = index === 0;
    next.disabled = index === line.moves.length;
    start.disabled = !shown.started && ended(g);
    pass.disabled = ended(g);
    form.hidden = shown.graded || !!resultText;
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input,button"))
      control.disabled = pending;
    root.querySelector("header")!.textContent = describe(g) + (active ? " · You play " + match?.side : "");
    message.textContent =
      resultText ||
      "Move " + index + " / " + line.moves.length + (last ? " · " + last : "") + (pending ? " · KataGo is thinking…" : "");
    if (asking && question) message.textContent = promptFor(question);
    if (save && !shown.graded && !asking) saveState();
    if (pending) void opponent(token);
  }
  update(!!shown.started);
  if (!shown.graded && !question && original.mark.length)
    openmente.tell({ position: identity(original), mark: original.mark.join(" ") });
});
