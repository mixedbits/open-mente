import { highlighted } from "./highlight.ts";
import { MOST_CODE } from "./own.ts";

/** A small editor for Python: a text field over the same text in color, with its lines numbered. */
export function editor(code: string, { edited, run }: { edited(): void; run(): void }) {
  const element = Object.assign(document.createElement("div"), { className: "editor" });
  const behind = document.createElement("pre");
  behind.setAttribute("aria-hidden", "true");
  const text = behind.appendChild(document.createElement("code"));
  const area = Object.assign(document.createElement("textarea"), { value: code, maxLength: MOST_CODE, spellcheck: false, wrap: "off", autocomplete: "off" });
  for (const [name, value] of [["aria-label", "Your Python"], ["aria-describedby", "keys"], ["autocapitalize", "off"], ["autocorrect", "off"]] as const) area.setAttribute(name, value);
  element.append(behind, area);

  let marked: number | undefined;
  const mark = (line?: number) => {
    marked = line;
    [...text.children].forEach((each, i) => (i === line ? each.setAttribute("aria-current", "step") : each.removeAttribute("aria-current")));
    const at = line === undefined ? undefined : (text.children[line] as HTMLElement | undefined);
    if (at && (at.offsetTop < area.scrollTop || at.offsetTop + 2 * at.offsetHeight > area.scrollTop + area.clientHeight)) area.scrollTop = at.offsetTop - area.clientHeight / 2;
  };
  const color = () => {
    text.replaceChildren(...area.value.split("\n").map((line) => {
      const each = document.createElement("span");
      each.append(...highlighted(line));
      return each;
    }));
    mark(marked);
  };
  area.onscroll = () => (text.style.transform = `translate(${-area.scrollLeft}px,${-area.scrollTop}px)`);
  area.oninput = () => {
    marked = undefined;
    color();
    edited();
  };
  /** Typed for the learner, so that they can undo it. */
  const type = (typed: string) => {
    if (document.execCommand(typed ? "insertText" : "delete", false, typed)) return;
    area.setRangeText(typed, area.selectionStart, area.selectionEnd, "end");
    area.dispatchEvent(new Event("input"));
  };
  // Tab indents, so there has to be another way out for the keyboard: Escape, then Tab.
  let isLeaving = false;
  area.onkeydown = (event) => {
    const { key, shiftKey } = event;
    if (key === "Shift") return;
    const wasLeaving = isLeaving;
    isLeaving = key === "Escape";
    if (event.isComposing) return;
    const { value, selectionStart: from, selectionEnd: to } = area;
    const start = value.lastIndexOf("\n", from - 1) + 1;
    const before = value.slice(start, from);
    if (key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      run();
    } else if (key === "Tab" && !wasLeaving) {
      event.preventDefault();
      if (from === to && !shiftKey) return type(" ".repeat(4 - (before.length % 4)));
      // All the lines that are chosen.
      const lines = value.slice(start, to).split("\n");
      const moved = lines.map((line) => (shiftKey ? line.replace(/^(\t| {1,4})/, "") : line && `    ${line}`));
      if (moved.join() === lines.join()) return;
      area.setSelectionRange(start, to);
      type(moved.join("\n"));
      const end = area.selectionEnd;
      if (from === to) area.setSelectionRange(Math.max(start, from - 4), Math.max(start, from - 4));
      else area.setSelectionRange(start, end);
    } else if (key === "Enter" && !shiftKey) {
      event.preventDefault();
      const indent = /^[ \t]*/.exec(before)![0];
      const line = before.replace(/#.*/, "").trim();
      type(`\n${line.endsWith(":") ? indent + (indent.includes("\t") ? "\t" : "    ") : /^(return|break|continue|pass|raise)\b/.test(line) ? indent.replace(/(\t| {1,4})$/, "") : indent}`);
    } else if (key === "Backspace" && !event.altKey && !event.metaKey && !event.ctrlKey && from === to && /^ +$/.test(before)) {
      event.preventDefault();
      area.setSelectionRange(from - (before.length % 4 || 4), from);
      type("");
    }
  };
  color();
  return { element, area, mark, 
    /** Puts other code in its place, which they can undo. */
    set(code: string) {
      const had = document.activeElement as HTMLElement | null;
      area.focus({ preventScroll: true });
      area.select();
      type(code);
      had?.focus({ preventScroll: true });
    },
  };
}
