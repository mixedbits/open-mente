/** Adds a close X to MathLive's on-screen keyboard toolbar, next to Copy when it is there. */
type Keyboard = {
  hide?: (options?: { animate?: boolean }) => void;
  addEventListener?: (type: string, listener: () => void) => void;
};

const CLOSE = "om-keyboard-close";
const keyboard = (): Keyboard | undefined => (window as unknown as { mathVirtualKeyboard?: Keyboard }).mathVirtualKeyboard;

function closeKeyboard(): void {
  const kb = keyboard();
  if (!kb) return;
  if (kb.hide) kb.hide({ animate: true });
}

/** Puts the X in the edit toolbar (or appends it), keeping it after Copy when Copy is shown. */
export function addMathKeyboardClose(): void {
  if (typeof document === "undefined") return;
  const toolbar = document.querySelector<HTMLElement>(".ML__keyboard .ML__edit-toolbar");
  if (!toolbar) return;
  let close = toolbar.querySelector<HTMLElement>(`.${CLOSE}`);
  if (!close) {
    close = document.createElement("div");
    close.className = `action ${CLOSE}`;
    close.setAttribute("role", "button");
    close.tabIndex = 0;
    close.setAttribute("aria-label", "Close math keyboard");
    close.title = "Close keyboard";
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';
    close.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeKeyboard();
    });
    close.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      closeKeyboard();
    });
  }
  const copy = toolbar.querySelector<HTMLElement>('[data-command*="copyToClipboard"]');
  if (copy) {
    if (close.previousElementSibling !== copy) copy.insertAdjacentElement("afterend", close);
  } else if (close.parentElement !== toolbar || close !== toolbar.lastElementChild) toolbar.append(close);
}

let watching = false;
let observed: HTMLElement | null = null;
let observer: MutationObserver | null = null;

/** Keeps the X on the current keyboard element (MathLive builds a new one after hide/show). */
function syncMathKeyboard(): void {
  if (typeof document === "undefined") return;
  const el = document.querySelector<HTMLElement>(".ML__keyboard");
  if (!el) return;
  if (el !== observed) {
    observer?.disconnect();
    observed = el;
    observer = new MutationObserver(() => addMathKeyboardClose());
    observer.observe(el, { childList: true, subtree: true });
  }
  addMathKeyboardClose();
}

/** Runs once mathLive is loaded: watches the keyboard element so the X survives toolbar redraws and reopenings. */
export function watchMathKeyboardClose(): void {
  if (watching || typeof document === "undefined") return;
  watching = true;
  if (document.querySelector(".ML__keyboard")) syncMathKeyboard();
  else {
    const finder = new MutationObserver(() => {
      if (!document.querySelector(".ML__keyboard")) return;
      finder.disconnect();
      syncMathKeyboard();
    });
    finder.observe(document.documentElement, { childList: true, subtree: true });
  }
  keyboard()?.addEventListener?.("virtual-keyboard-toggle", syncMathKeyboard);
}
