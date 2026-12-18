import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SketchbookEntry } from "./api.ts";
import { MathText } from "./MathText.tsx";
import { drawnEntry, SKETCHBOOK_EMPTY, SketchbookList, whereDrawn } from "./Sketchbook.tsx";
import { showModalFrom, SketchDialog, sketchDialogEvents } from "./SketchFigure.tsx";

// Expand and the Sketchbook (SK8): a sketch seen large in a dialog, and the sketches the tutors drew, listed.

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
    const html = renderToStaticMarkup(<SketchDialog block={STEPS} onClose={() => {}} />);
    const named = /<dialog class="sketch-dialog" aria-labelledby="([^"]+)" aria-describedby="([^"]+)">/.exec(html);
    expect(named).not.toBeNull();
    expect(html).toContain(`<h2 id="${named![1]}">A request</h2>`);
    expect(html).toMatch(new RegExp(`<p id="${named![2]}" class="visually-hidden">A request\\.[^<]*API[^<]*</p>`));
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain(">Next</button>");
    expect(html).toContain(">Replay</button>");
    expect(html).not.toContain("sketch-expand");
    expect(html).toContain("<svg");
  });

  it("is called a sketch when it has no title, and says so when nothing in it can be drawn", () => {
    expect(renderToStaticMarkup(<SketchDialog block={'a = circle "A"'} onClose={() => {}} />)).toMatch(/<h2 id="[^"]+">A sketch<\/h2>/);
    const broken = renderToStaticMarkup(<SketchDialog block={"%%% <b>no</b>"} onClose={() => {}} />);
    expect(broken).toContain("sketch-failed");
    expect(broken).not.toContain("<b>");
  });

  it("opens as a modal and, closed, gives focus back to what opened it", () => {
    const dialog = { open: false, showModal: vi.fn(() => void (dialog.open = true)), close: vi.fn(() => void (dialog.open = false)) };
    const opener = { focus: vi.fn() } as unknown as Element;
    const close = showModalFrom(dialog, opener);
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    close();
    expect(dialog.close).toHaveBeenCalledTimes(1);
    expect((opener as unknown as { focus: () => void }).focus).toHaveBeenCalledTimes(1);
    // Closed already (Esc closed it): not closed again; focus still goes back. Nothing had focus: nothing to give back.
    showModalFrom(dialog, null)();
    dialog.open = false;
    expect(() => showModalFrom(dialog, opener)).not.toThrow();
  });

  it("closes on Esc (the browser's close) and on the backdrop, not on a click inside", () => {
    const onClose = vi.fn();
    const events = sketchDialogEvents(onClose);
    events.onClose();
    expect(onClose).toHaveBeenCalledTimes(1);
    const dialog = {} as EventTarget;
    events.onClick({ target: dialog, currentTarget: dialog } as never);
    expect(onClose).toHaveBeenCalledTimes(2);
    events.onClick({ target: {} as EventTarget, currentTarget: dialog } as never);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

const entry = (block: string, from: SketchbookEntry["from"], at = "2026-12-10T10:00:00Z"): SketchbookEntry => ({ block, title: null, at, from });

describe("the Sketchbook (SK8)", () => {
  it("says in one line what goes there when it is empty", () => {
    const html = renderToStaticMarkup(<SketchbookList sketches={[]} onOpen={() => {}} linkTo={() => null} />);
    expect(html).toBe(`<p class="muted sketchbook-empty">${escaped(SKETCHBOOK_EMPTY)}</p>`);
  });

  it("lists each sketch as a small still with its title, date and where it was drawn, and a link where the page can go", () => {
    const sketches = [
      entry(STILL, { kind: "space" }),
      entry('a = circle "Alpha"', { kind: "lesson", sessionId: "s1", title: "Orbits", done: true }, "2026-12-09T10:00:00Z"),
    ].map(drawnEntry);
    const html = renderToStaticMarkup(<SketchbookList sketches={sketches} onOpen={() => {}} linkTo={(from) => (from.kind === "space" ? { label: "Go to the conversation", go: () => {} } : null)} />);
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html.match(/class="sketchbook-thumb" aria-hidden="true"><svg /g)).toHaveLength(2);
    expect(html).toContain('<span class="note-name">The sun and the earth</span>');
    // No title: its words.
    expect(html).toMatch(/<span class="note-name">[^<]*Alpha[^<]*<\/span>/);
    expect(html).toContain("This space&#x27;s tutor");
    expect(html).toContain("Lesson: Orbits");
    expect(html).toContain("2026");
    expect(html.match(/Go to the conversation/g)).toHaveLength(1);
    expect(whereDrawn({ kind: "goal" })).toBe("The goal's tutor");
    expect(whereDrawn({ kind: "lesson", sessionId: "s", title: null, done: false })).toBe("A lesson");
  });

  it("opens a sketch when it is picked, and follows its link", () => {
    const onOpen = vi.fn();
    const go = vi.fn();
    const sketches = [entry(STILL, { kind: "goal" })].map(drawnEntry);
    const tree = SketchbookList({ sketches, onOpen, linkTo: () => ({ label: "Go to the conversation", go }) });
    const buttons = elementsIn(tree).filter((e) => e.type === "button");
    buttons.find((b) => b.props.className === "sketchbook-open")!.props.onClick!();
    expect(onOpen).toHaveBeenCalledWith(sketches[0]);
    buttons.find((b) => b.props.className === "link")!.props.onClick!();
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("puts nothing a writer typed into the page as markup", () => {
    const hostile = entry('title: x</title><script>alert(1)</script>\na = rect "<img src=x onerror=alert(1)>"', { kind: "goal" });
    const html = renderToStaticMarkup(<SketchbookList sketches={[drawnEntry(hostile)]} onOpen={() => {}} linkTo={() => null} />);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });
});
