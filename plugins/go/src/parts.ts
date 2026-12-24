/** The small pieces the page under a board is made of. */

export function made<K extends keyof HTMLElementTagNameMap>(name: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(name);
  element.className = className;
  element.textContent = text;
  return element;
}

export function button(text: string, act: () => void): HTMLButtonElement {
  const element = made("button", "", text);
  element.type = "button";
  element.addEventListener("click", act);
  return element;
}

const ICONS = {
  back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", again: "M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5", undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  close: "M6 6l12 12M18 6L6 18", first: "M18 5l-7 7 7 7M7 5v14", last: "M6 5l7 7-7 7M17 5v14", play: "M8 5l11 7-11 7z", pause: "M9 5v14M15 5v14",
  plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  remove: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
} as const;

/** A button that is a sign, and says what it does to who points at it or hears it. */
export function icon(name: keyof typeof ICONS, says: string, act: () => void, isOff = false): HTMLButtonElement {
  // One that does nothing now stays there, for the keyboard that is on it.
  const element = button("", () => isOff || act());
  element.className = "icon";
  element.title = says;
  element.setAttribute("aria-label", says);
  element.setAttribute("aria-disabled", String(isOff));
  const space = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(space, "svg");
  const path = document.createElementNS(space, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  element.append(svg);
  element.dataset["key"] = name === "again" ? "next" : name === "pause" ? "play" : name;
  return element;
}

/** Everything that can be pressed under a board, in one row: what goes back and forth at the left, what begins something at the right. */
export function bar(left: readonly HTMLElement[], right: readonly HTMLElement[] = []): HTMLElement {
  const row = made("div", "go-bar");
  row.append(...left, ...(right.length ? [made("span", "gap"), ...right] : []));
  return row;
}

/** One of a few, each to be seen at once. */
export function choices<T extends string>(name: string, legend: string, options: readonly (readonly [T, string])[], chosen: T, choose: (value: T) => void): HTMLFieldSetElement {
  const set = made("fieldset", "go-choices");
  set.append(made("legend", "", legend));
  for (const [value, text] of options) {
    const label = made("label", "", ` ${text}`);
    const input = made("input");
    Object.assign(input, { type: "radio", name, value, checked: value === chosen });
    input.addEventListener("change", () => choose(value));
    label.prepend(input);
    set.append(label);
  }
  return set;
}
