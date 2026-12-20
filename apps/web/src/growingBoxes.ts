/**
 * Every text box grows with what is typed in it (TI2): from its own size (its rows, or its minimum height) up to the
 * cap in styles.css, and scrolls only past that. One listener for the whole page, so no box has to opt in.
 *
 * A box's text also changes without typing: cleared after a question is sent, filled in when a draft comes back.
 * React sets it through the `value` property, so that setter is wrapped to size the box again too.
 */

/** The parts of a text box sizing it reads and sets. */
export interface Sizable {
  scrollHeight: number;
  clientHeight: number;
  offsetHeight: number;
  isConnected: boolean;
  style: { height: string; overflowY: string };
}

/** Size a box to its text: its own size first (height `auto` keeps its rows), then as tall as the text, borders included. */
export function fitToText(box: Sizable): void {
  if (!box.isConnected) return;
  box.style.height = "auto";
  // Hidden (or not laid out yet): nothing to measure.
  if (box.scrollHeight === 0) return;
  const borders = box.offsetHeight - box.clientHeight;
  box.style.height = `${box.scrollHeight + borders}px`;
  // Past the cap in styles.css the box scrolls; below it, no scroll bar.
  box.style.overflowY = box.scrollHeight > box.clientHeight + 1 ? "auto" : "hidden";
}

/**
 * Size a box without moving the page: for a moment the box is back at its own size, and a page (or panel) scrolled near
 * its end would be pulled up by it. Every scrolled container around the box keeps its place.
 */
function fit(box: HTMLTextAreaElement): void {
  const scrolled: [Element, number][] = [];
  for (let el = box.parentElement; el; el = el.parentElement) if (el.scrollTop > 0) scrolled.push([el, el.scrollTop]);
  const page = document.scrollingElement;
  if (page && page.scrollTop > 0 && !scrolled.some(([el]) => el === page)) scrolled.push([page, page.scrollTop]);
  fitToText(box);
  for (const [el, top] of scrolled) el.scrollTop = top;
}

/** Size a box once it is laid out (a box just put on the page has no height yet). */
function fitSoon(box: HTMLTextAreaElement): void {
  requestAnimationFrame(() => fit(box));
}

/** Grow every text box on the page with its text. Call once, before the page is drawn. */
export function growTextBoxes(doc: Document = document): void {
  doc.addEventListener("input", (e) => {
    if (e.target instanceof HTMLTextAreaElement) fit(e.target);
  });

  // Text put in without typing (sent and cleared, a draft back, a reply quoted in).
  const proto = HTMLTextAreaElement.prototype;
  const value = Object.getOwnPropertyDescriptor(proto, "value")!;
  Object.defineProperty(proto, "value", {
    ...value,
    set(this: HTMLTextAreaElement, text: string) {
      value.set!.call(this, text);
      fitSoon(this);
    },
  });

  // Boxes put on the page with text already in them.
  new MutationObserver((changes) => {
    for (const change of changes) {
      for (const node of change.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node instanceof HTMLTextAreaElement) fitSoon(node);
        else node.querySelectorAll("textarea").forEach(fitSoon);
      }
    }
  }).observe(doc.documentElement, { childList: true, subtree: true });

  // A wider or narrower window wraps the text again.
  let pending = 0;
  doc.defaultView?.addEventListener("resize", () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => doc.querySelectorAll("textarea").forEach(fit));
  });
}
