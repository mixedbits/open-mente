import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SketchbookEntry } from "./api.ts";
import { MathText } from "./MathText.tsx";
import { escClosesBar } from "./FindBar.tsx";
import { ConfirmButton } from "./Confirm.tsx";
import { drawnEntry, focusAfterRemove, olderLine, removeAndReread, SKETCHBOOK_EMPTY, SketchbookList, whereDrawn, type DrawnEntry } from "./Sketchbook.tsx";
import { EXPAND_AT_MOST, expandedLimit, showModalFrom, SketchDialog, sketchDialogEvents } from "./SketchFigure.tsx";

// Expand and the Sketchbook (SK8, SK10): a sketch seen large in a dialog, and the sketches the tutors drew, listed.

const STILL = 'title: The sun and the earth\nsun = circle "Sun" fill yellow\nearth = circle "Earth" fill blue\nrow sun earth';
const STEPS = 'title: A request\nstep: The request arrives\napi = rect "API"\ndb = rect "Database"\nrow api db\napi -> db\npulse api\nstep: It is stored\nflow api -> db';

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

type Clickable = ReactElement<{ onClick?: () => void; className?: string; children?: ReactNode }>;

/** Every element in a tree of elements made without rendering (the list has no hooks). */
function elementsIn(node: ReactNode): Clickable[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!isValidElement(node)) return [];
  const element = node as Clickable;
  return [element, ...elementsIn(element.props.children)];
}

describe("Expand on a sketch (SK8)", () => {
  it("is offered on every sketch drawn in the text, as a button that opens a dialog", () => {
    for (const block of [STILL, STEPS]) {
      const html = renderToStaticMarkup(<MathText text={"```sketch\n" + block + "\n```"} />);
      expect(html).toContain('class="sketch-expand" aria-haspopup="dialog"');
      expect(html).toContain("Expand</button>");
      expect(html).not.toContain("<dialog");
    }
  });

  it("opens the sketch in a dialog named by its title and described by its words, still with its steps and Replay, and no Expand", () => {
    const html = renderToStaticMarkup(<SketchDialog block={STEPS} opener={null} onClose={() => {}} />);
    const named = /<dialog class="sketch-dialog" aria-labelledby="([^"]+)" aria-describedby="([^"]+)">/.exec(html);
    expect(named).not.toBeNull();
    expect(html).toContain(`<h2 id="${named![1]}">A request</h2>`);
    expect(html).toMatch(new RegExp(`<p id="${named![2]}" class="visually-hidden">A request\\.[^<]*API[^<]*</p>`));
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain(">Next</button>");
    expect(html).toContain(">Replay</button>");
    expect(html).not.toContain("sketch-expand");
    expect(html).toContain("<svg");
    // Its content, padding and all, is inside a body that fills it: only the backdrop is the dialog itself (SK10).
    expect(html).toMatch(/<dialog [^>]*><div class="sketch-dialog-body" style="[^"]*--sketch-max-w/);
  });

  it("is called a sketch when it has no title, and says so when nothing in it can be drawn", () => {
    expect(renderToStaticMarkup(<SketchDialog block={'a = circle "A"'} opener={null} onClose={() => {}} />)).toMatch(/<h2 id="[^"]+">A sketch<\/h2>/);
    const broken = renderToStaticMarkup(<SketchDialog block={"%%% <b>no</b>"} opener={null} onClose={() => {}} />);
    expect(broken).toContain("sketch-failed");
    expect(broken).not.toContain("<b>");
  });

  it("opens as a modal and, closed, gives focus back to the button that opened it", () => {
    const dialog = { open: false, showModal: vi.fn(() => void (dialog.open = true)), close: vi.fn(() => void (dialog.open = false)) };
    const opener = { focus: vi.fn() } as unknown as HTMLElement;
    const close = showModalFrom(dialog, opener);
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    close();
    expect(dialog.close).toHaveBeenCalledTimes(1);
    expect(opener.focus).toHaveBeenCalledTimes(1);
    // Without scrolling: the conversation it was opened from stays where it was.
    expect(opener.focus).toHaveBeenCalledWith({ preventScroll: true });
    // Closed already (Esc closed it): not closed again; focus still goes back.
    showModalFrom(dialog, opener);
    dialog.open = false;
    showModalFrom(dialog, null)();
    expect(dialog.close).toHaveBeenCalledTimes(2);
  });

  it("closes on Esc (the browser's close) and on a click begun and ended on the backdrop; not inside, nor a drag let go outside (SK10)", () => {
    const onClose = vi.fn();
    const events = sketchDialogEvents(onClose);
    events.onClose();
    expect(onClose).toHaveBeenCalledTimes(1);
    const dialog = {} as EventTarget;
    const inside = {} as EventTarget;
    const on = (target: EventTarget) => ({ target, currentTarget: dialog }) as never;
    events.onPointerDown(on(dialog));
    events.onClick(on(dialog));
    expect(onClose).toHaveBeenCalledTimes(2);
    events.onPointerDown(on(inside));
    events.onClick(on(inside));
    expect(onClose).toHaveBeenCalledTimes(2);
    // A 3D sketch turned by dragging, let go over the backdrop: the click lands on the dialog, but began inside.
    events.onPointerDown(on(inside));
    events.onClick(on(dialog));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("draws it at most four times its own size (SK10)", () => {
    expect(EXPAND_AT_MOST).toBe(4);
    expect(expandedLimit('<svg role="img" height="136" width="370.5" viewBox="0 0 370.5 136">')).toEqual({ "--sketch-max-w": "1482px", "--sketch-max-h": "544px" });
  });

  it("Esc closes an open dialog before the find bar (SK10)", () => {
    const page = (dialogOpen: boolean) => ({ querySelector: (q: string) => (q === "dialog[open]" && dialogOpen ? ({} as Element) : null) });
    expect(escClosesBar(true, page(false))).toBe(true);
    expect(escClosesBar(true, page(true))).toBe(false);
    expect(escClosesBar(false, page(false))).toBe(false);
  });
});

let nextId = 1;
const entry = (block: string, from: SketchbookEntry["from"], { at = "2026-12-10T10:00:00Z", linked = true, name = "A sketch" } = {}): DrawnEntry =>
  drawnEntry({ id: nextId++, block, format: "sketch", name, at, from, linked });
const none = { onOpen: () => {}, onRemove: () => {}, linkTo: () => null };

describe("the Sketchbook (SK8, SK10)", () => {
  it("says in one line what goes there when it is empty", () => {
    const html = renderToStaticMarkup(<SketchbookList sketches={[]} older={0} {...none} />);
    expect(html).toBe(`<p class="muted sketchbook-empty">${escaped(SKETCHBOOK_EMPTY)}</p>`);
  });

  it("lists each sketch as a card with a still, its name, date and where it was drawn, a link inside it while that is still there, and Remove", () => {
    const sketches = [
      entry(STILL, { kind: "space", messageId: 4 }, { name: "The sun and the earth" }),
      entry('a = circle "Alpha"', { kind: "lesson", sessionId: "s1", title: "Orbits", messageId: 4 }, { at: "2026-12-09T10:00:00Z", name: "Labelled: Alpha." }),
      entry(STILL, { kind: "space", messageId: 2 }, { linked: false, name: "Started over" }),
    ];
    const linkTo = (s: DrawnEntry) => (s.from.kind === "space" ? { label: "Go to the conversation", go: () => {} } : null);
    const html = renderToStaticMarkup(<SketchbookList sketches={sketches} older={0} {...none} linkTo={linkTo} />);
    expect(html.match(/<li class="sketchbook-card">/g)).toHaveLength(3);
    expect(html.match(/class="sketchbook-thumb" aria-hidden="true"><svg /g)).toHaveLength(3);
    expect(html).toContain('<span class="note-name">The sun and the earth</span>');
    expect(html).toContain('<span class="note-name">Labelled: Alpha.</span>');
    expect(html).toContain("This space&#x27;s tutor");
    expect(html).toContain("Lesson: Orbits");
    expect(html).toContain("2026");
    // Only where the reply is still there; inside the card.
    expect(html.match(/Go to the conversation/g)).toHaveLength(1);
    expect(html).toMatch(/<li class="sketchbook-card">(?:(?!<\/li>).)*Go to the conversation(?:(?!<\/li>).)*<\/li>/);
    expect(html.match(/>Remove from sketchbook</g)).toHaveLength(3);
    expect(html).not.toContain("older");
    expect(whereDrawn({ kind: "goal", messageId: 1 })).toBe("The goal's tutor");
    expect(whereDrawn({ kind: "lesson", sessionId: null, title: null, messageId: 4 })).toBe("A lesson");
  });

  it("says when older sketches aren't shown", () => {
    const html = renderToStaticMarkup(<SketchbookList sketches={[entry(STILL, { kind: "goal", messageId: 1 })]} older={12} {...none} />);
    expect(html).toContain('<p class="muted sketchbook-older">12 older sketches aren&#x27;t shown.</p>');
    expect(olderLine(1)).toBe("1 older sketch isn't shown.");
    expect(olderLine(0)).toBeNull();
  });

  it("opens a sketch when it is picked, with the button as the opener, follows its link, and takes it out", () => {
    const onOpen = vi.fn();
    const onRemove = vi.fn();
    const go = vi.fn();
    const sketch = entry(STILL, { kind: "goal", messageId: 1 });
    const list = SketchbookList({ sketches: [sketch], older: 0, onOpen, onRemove, linkTo: () => ({ label: "Go to the conversation", go }) });
    // The card is a component of its own: made here with its props, as React would.
    const card = elementsIn(list).find((e) => (e.props as { entry?: unknown }).entry === sketch)!;
    const tree = (card.type as (p: unknown) => ReactNode)(card.props);
    const buttons = elementsIn(tree).filter((e) => e.type === "button");
    const button = {} as HTMLElement;
    (buttons.find((b) => b.props.className === "sketchbook-open")!.props.onClick as unknown as (e: { currentTarget: HTMLElement }) => void)({ currentTarget: button });
    expect(onOpen).toHaveBeenCalledWith(sketch, button);
    buttons.find((b) => b.props.children === "Go to the conversation")!.props.onClick!();
    expect(go).toHaveBeenCalledTimes(1);
    // Removing asks first (SK11): the app's ConfirmButton, which acts only once it is confirmed.
    const confirm = elementsIn(tree).find((e) => e.type === ConfirmButton)! as unknown as ReactElement<{ onConfirm: () => void; ask: string; yes: string }>;
    expect(confirm.props.ask).toBe("Remove this sketch? It can't be put back.");
    expect(onRemove).not.toHaveBeenCalled();
    confirm.props.onConfirm();
    expect(onRemove).toHaveBeenCalledWith(sketch);
  });

  it("gives focus, once one is removed, to the next card, else the one before, else the heading (SK11)", () => {
    expect(focusAfterRemove([5, 4, 3], 4)).toBe(3);
    expect(focusAfterRemove([5, 4, 3], 3)).toBe(4);
    expect(focusAfterRemove([5], 5)).toBeNull();
    expect(focusAfterRemove([5, 4], 9)).toBeNull();
  });

  it("reads the book again after a removal, so an older sketch moves up and the count is right (SK11)", async () => {
    const log: string[] = [];
    const after = { sketches: [], older: 3 };
    const result = await removeAndReread([7, 6], 7, {
      remove: async (id) => void log.push(`remove ${id}`),
      read: async () => {
        log.push("read");
        return after;
      },
    });
    expect(log).toEqual(["remove 7", "read"]);
    expect(result).toEqual({ book: after, focus: 6 });
  });

  it("puts nothing a writer typed into the page as markup", () => {
    const hostile = entry('title: x</title><script>alert(1)</script>\na = rect "<img src=x onerror=alert(1)>"', { kind: "goal", messageId: 1 }, { name: "x</title><script>alert(1)</script>" });
    const html = renderToStaticMarkup(<SketchbookList sketches={[hostile]} older={0} {...none} />);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });
});

/**
 * The background a selector ends up with in a colour scheme: the last rule naming it exactly (in its selector list) at
 * the top level or in a `prefers-color-scheme` block for that scheme, as the cascade picks between rules of the same
 * specificity. Other media blocks are left out.
 */
function backgroundOf(css: string, selector: string, scheme: "light" | "dark"): string | undefined {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let found: string | undefined;
  let media: string | null = null;
  let depth = 0;
  let mediaDepth = -1;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") {
      const head = text.slice(start, i).trim();
      if (head.startsWith("@media")) {
        media = head;
        mediaDepth = depth;
      } else {
        const close = text.indexOf("}", i);
        const applies = media === null || media.includes(`prefers-color-scheme: ${scheme}`);
        const names = head.split(",").map((s) => s.trim());
        const background = /(?:^|;)\s*background:\s*([^;]+)/.exec(text.slice(i + 1, close))?.[1]?.trim();
        if (applies && names.includes(selector) && background) found = background;
        i = close;
        start = close + 1;
        continue;
      }
      depth++;
      start = i + 1;
    } else if (c === "}") {
      depth--;
      if (depth === mediaDepth) {
        media = null;
        mediaDepth = -1;
      }
      start = i + 1;
    }
  }
  return found;
}

describe("a sketch in dark mode", () => {
  it("has each colour the sketchbook draws with swapped for its dark one, on the surface", async () => {
    const { readFileSync } = await import("node:fs");
    const { DARK, LIGHT } = await import("@openmente/sketch");
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    const dark = /\/\* A sketch in dark mode[\s\S]*?@media \(prefers-color-scheme: dark\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(backgroundOf(css, ".sketch-picture", "dark")).toBe("var(--surface)");
    expect(backgroundOf(css, ".sketchbook-thumb", "dark")).toBe("var(--surface)");
    expect(backgroundOf(css, ".sketch-picture", "light")).toBe("#fff");
    expect(backgroundOf(css, ".sketchbook-thumb", "light")).toBe("#fff");
    for (const key of Object.keys(LIGHT) as (keyof typeof LIGHT)[]) {
      expect(dark).toContain(`.sk [stroke="${LIGHT[key]}"] { stroke: ${DARK[key]}; }`);
      expect(dark).toContain(`.sk [fill="${LIGHT[key]}"] { fill: ${DARK[key]}; }`);
    }
  });
});
