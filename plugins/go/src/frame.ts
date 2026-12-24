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
  onShow(fn: (root: HTMLElement, shown: Shown) => void): void;
  keep(state: unknown, words: string): void;
  tell(data: unknown): void;
  onTold(handler: (data: unknown) => void): void;
  ask(data: unknown): Promise<unknown>;
};

openmente.onShow((root, shown) => {
  const original = read(shown.block);
  let line = original,
    index = line.moves.length;
  const saved = shown.kept as { block: string; index: number } | null;
  if (!shown.graded && typeof saved?.block === "string") {
    try {
      const restored = read(saved.block);
      if (Number.isInteger(saved.index) && saved.index >= 0 && saved.index <= restored.moves.length) {
        line = restored;
        index = saved.index;
      }
    } catch {
      /* A stale save leaves the lesson intact. */
    }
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
    line = original;
    index = line.moves.length;
    update();
  });
  const submit = () => move(input.value.trim().toUpperCase());
  button(form, "Play", submit);
  const pass = button(form, "Pass", () => move("PASS"));
  function move(p: string) {
    if (shown.graded) return;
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
  if (!shown.graded)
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
    prev.disabled = index === 0;
    next.disabled = index === line.moves.length;
    pass.disabled = ended(g);
    form.hidden = shown.graded || ended(g);
    root.querySelector("header")!.textContent = describe(g);
    message.textContent =
      "Move " + index + " / " + line.moves.length + (last ? " · " + last : "") + (ended(g) ? " · Game over" : "");
    if (save && !shown.graded)
      openmente.keep({ block: blockOf(line), index }, describe(g) + " Go[" + identity(g).replaceAll("\n", "|") + "]");
  }
  update(false);
  if (!shown.graded && original.mark.length) openmente.tell({ position: identity(original), mark: original.mark.join(" ") });
});
