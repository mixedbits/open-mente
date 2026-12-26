export const SUITS: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
export function made<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}
export function button(text: string, act: () => void, className = ""): HTMLButtonElement {
  const element = made("button", className, text);
  element.type = "button";
  element.onclick = act;
  return element;
}
/** Buttons side by side, under each other where there is no room. */
export function row(className: string, ...elements: (HTMLElement | string)[]): HTMLElement {
  const element = made("div", "sim-controls " + className);
  element.append(...elements);
  return element;
}
export function cardsOf(text: string): HTMLElement[] {
  return (text.match(/../g) ?? []).filter((card) => card !== "??").map((card) => made("span", `card${/[dh]/.test(card[1]!) ? " red" : ""}`, card[0]! + SUITS[card[1]!]! + " "));
}
export function bin(label: string, act: () => void): HTMLButtonElement {
  const element = button("", act);
  element.setAttribute("aria-label", label);
  element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
  return element;
}
