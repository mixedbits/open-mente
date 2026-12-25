import type { replay } from "./index.ts";

/** Include once in the sealed frame's stylesheet. Colors inherit from the frame. */
export const controlStyles = `
.sim-controls[hidden]{display:none}
.sim-controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;margin:10px 0;min-width:0}
.sim-controls>*{box-sizing:border-box;min-width:0;max-width:100%;overflow-wrap:anywhere}
.sim-controls legend{padding:0;font-weight:600}
.sim-controls input,.sim-controls button{font:inherit;color:inherit;accent-color:var(--sim-accent,auto);margin:0;min-height:36px}
.sim-controls input[type=number],.sim-controls button{border:1px solid currentColor;border-radius:7px;background:transparent;padding:5px 9px}
.sim-controls button:enabled,.sim-controls input[type=range],.sim-controls input[type=checkbox]{cursor:pointer}
.sim-controls button:disabled{opacity:.5}
.sim-controls :focus-visible{outline:2px solid currentColor;outline-offset:2px}
.sim-controls input[type=range]{flex:1 1 90px;width:100%}
.sim-controls input[type=number]{width:7em}
.sim-controls input[type=checkbox]{width:18px}
.sim-controls input:invalid{border-style:dashed}
.sim-controls .sim-track{display:flex;align-items:center;gap:12px;width:100%;font-variant-numeric:tabular-nums}
.sim-track span{white-space:nowrap}
fieldset.sim-controls{padding:0;border:0}
`;

function input(type: string, label: string) {
  const el = document.createElement("input");
  el.type = type;
  el.setAttribute("aria-label", label);
  return el;
}

/** Continuous slider with a precise numeric alternative. Incomplete edits are local until valid. */
export function quantity(label: string, min: number, max: number, initial: number, changed: (value: number) => void) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(min < max)) throw new RangeError("Invalid bounds");
  const element = document.createElement("fieldset");
  element.className = "sim-controls";
  const legend = document.createElement("legend");
  legend.textContent = label;
  const slider = input("range", label),
    number = input("number", label);
  for (const field of [slider, number]) {
    field.min = String(min);
    field.max = String(max);
    field.step = "any";
  }
  element.append(legend, slider, number);
  function set(value: number) {
    if (!Number.isFinite(value) || value < min || value > max) throw new RangeError("Value outside bounds");
    slider.value = number.value = String(value);
  }
  set(initial);
  slider.oninput = () => {
    number.value = slider.value;
    changed(slider.valueAsNumber);
  };
  number.oninput = () => {
    if (!number.validity.valid || !Number.isFinite(number.valueAsNumber)) return;
    slider.value = number.value;
    changed(number.valueAsNumber);
  };
  number.onblur = () => {
    number.value = slider.value;
  };
  return { element, set };
}

export function toggle(label: string, initial: boolean, changed: (checked: boolean) => void) {
  const element = document.createElement("label");
  element.className = "sim-controls";
  const box = input("checkbox", label);
  box.checked = initial;
  box.onchange = () => changed(box.checked);
  element.append(box, label);
  return element;
}

/** Start paused, preserve focus across steps, and stop when the frame replaces the controls. */
export function timeline(label: string, cursor: ReturnType<typeof replay>, changed: () => void) {
  const element = document.createElement("div");
  element.className = "sim-controls";
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", label);
  const track = document.createElement("div");
  track.className = "sim-track";
  const scrub = input("range", label);
  scrub.min = "1";
  scrub.max = String(cursor.length);
  const count = document.createElement("span");
  track.append(scrub, count);
  element.append(track);
  function button(text: string, click: () => void) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.onclick = click;
    element.append(b);
    return b;
  }
  let timer: number | undefined;
  function pause() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = "Play";
  }
  function refresh() {
    scrub.value = String(cursor.index + 1);
    count.textContent = scrub.value + " / " + cursor.length;
    scrub.setAttribute("aria-valuetext", scrub.value + " of " + cursor.length);
    back.disabled = !cursor.canUndo;
    next.disabled = !cursor.canRedo;
    if (!cursor.canRedo) pause();
  }
  function seek(step: number) {
    pause();
    cursor.seek(step);
    refresh();
    changed();
  }
  scrub.oninput = () => seek(scrub.valueAsNumber - 1);
  const back = button("Back", () => seek(cursor.index - 1));
  const play = button("Play", () => {
    if (timer !== undefined) return pause();
    if (!cursor.canRedo) seek(0);
    play.textContent = "Pause";
    timer = window.setInterval(() => {
      if (!element.isConnected || document.hidden) return pause();
      cursor.redo();
      refresh();
      changed();
    }, 1200);
  });
  const next = button("Next", () => seek(cursor.index + 1));
  button("Replay", () => seek(0));
  refresh();
  if (cursor.length === 1) element.hidden = true;
  return { element, pause };
}
