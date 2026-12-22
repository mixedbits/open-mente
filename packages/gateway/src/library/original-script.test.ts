import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { FRAME_SCRIPT } from "./original-script.ts";

/**
 * The frame's script on a page without a layout: styles are the ones written on each element, and each text is a line
 * of its own, 20 pixels high. Where things are drawn is tried in real browsers.
 */
const INITIAL = { display: "block", visibility: "visible", opacity: "1", color: "rgb(0, 0, 0)", backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none", position: "static", transform: "none", overflowX: "visible", overflowY: "visible", filter: "none", clip: "auto", clipPath: "none" };
const INLINE = /^(A|B|I|SPAN|EM|IMG|MATH|MI)$/i;
const WINDOW = { innerWidth: 800, innerHeight: 600 };

/** `tick`: how many milliseconds pass each time the script looks at the clock. */
function open(body: string, tick = 0, /** What the pointer finds on top of everything, as for a layer a style sheet adds to it. */ over: string | null = null) {
  const { document, Document, Element } = parseHTML(`<!doctype html><html><head></head><body>${body}</body></html>`);
  const said: Record<string, unknown>[] = [];
  const heard: Record<string, ((e: unknown) => void)[]> = {};
  const app = { postMessage: (m: Record<string, unknown>) => said.push(m) };

  let stylesRead = 0;
  let clock = 0;
  const later: (() => void)[] = [];
  for (const el of Array.from(document.querySelectorAll("[style]"))) Object.defineProperty(el, "style", { value: { getPropertyPriority: () => "" } });

  const styleOf = (el: Element): Record<string, string> => {
    const written: Record<string, string> = {};
    for (const rule of (el.getAttribute("style") ?? "").split(";")) {
      const [name, value] = rule.split(":").map((x) => x.trim());
      if (name && value) written[name.replace(/-(.)/g, (_, c: string) => c.toUpperCase())] = value;
    }
    const around = el.parentElement ? styleOf(el.parentElement) : INITIAL;
    return { ...INITIAL, display: INLINE.test(el.tagName) ? "inline" : "block", visibility: around.visibility!, color: around.color!, ...written };
  };
  const line = { left: 0, right: 100, top: 100, bottom: 120, width: 100, height: 20 };
  const proto = Document.prototype as unknown as Record<string, unknown>;
  class FakeRange {
    private node: Element | null = null;
    selectNodeContents(node: Element) { this.node = node; }
    setStart(node: Element) { this.node = node; }
    setEnd() {}
    getClientRects() { return this.node ? [line] : []; }
    getBoundingClientRect() { return line; }
  }
  proto.createRange = () => new FakeRange();
  proto.elementsFromPoint = () => {
    const found = Array.from(document.querySelectorAll("body *")).reverse();
    return over ? [document.querySelector(over)!, ...found, document.body] : found;
  };
  Object.defineProperty(proto, "currentScript", { configurable: true, get: () => null });
  for (const [name, value] of Object.entries({ clientWidth: 800, clientHeight: 600, scrollWidth: 800, scrollHeight: 600, clientLeft: 0, clientTop: 0 })) {
    Object.defineProperty(document.documentElement, name, { configurable: true, value });
    Object.defineProperty(document.body, name, { configurable: true, value });
  }
  (Element.prototype as unknown as Record<string, unknown>).getBoundingClientRect = () => line;

  const window = {
    ...WINDOW, parent: app, pageXOffset: 0, pageYOffset: 0, // (`data-after`: the opacity of a layer a style sheet adds to the element.)
    getComputedStyle: (el: Element, pseudo?: string) => (stylesRead++, pseudo ? (pseudo === "::after" && el.getAttribute("data-after") ? { content: '""', opacity: el.getAttribute("data-after")!, visibility: "visible", position: "fixed", zIndex: "60", backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none", width: "0px", height: "0px" } : null) : styleOf(el)), scrollTo() {}, scrollBy() {},
    matchMedia: () => ({ matches: false }), getSelection: () => ({ isCollapsed: true }),
    addEventListener: (type: string, listener: (e: unknown) => void) => (heard[type] ??= []).push(listener),
  };
  new Function("window", "document", "Document", "Element", "requestAnimationFrame", "performance", "setTimeout", FRAME_SCRIPT)(window, document, Document, Element, (f: () => void) => f(), { now: () => (clock += tick) }, (f: () => void) => later.push(f));
  const tell = (type: string, e: unknown) => heard[type]?.forEach((listener) => listener(e));
  tell("load", {});
  return {
    said,
    tell,
    document,
    where() {
      tell("message", { source: app, data: { om: 1, type: "where", seq: 17, inset: 0 } });
      return said.find((m) => m.type === "place");
    },
    stylesRead: () => stylesRead,
    /** Runs what the script put off; how many times it had to. */
    wait() {
      let turns = 0;
      for (let next = later.shift(); next && turns < 1000; next = later.shift(), turns++) next();
      return turns;
    },
    find(quote: string, source: unknown = app) {
      const before = said.length;
      tell("message", { source, data: { om: 1, type: "find", seq: 1, quote } });
      return said.slice(before).find((m) => m.type === "found")?.seen;
    },
  };
}

describe("the script in a saved page's frame (OV3)", () => {
  it("is plain enough for older web views, and can be put in a page", () => {
    expect(FRAME_SCRIPT).not.toMatch(/<\/script|\(\?<[=!]|\?\?=|\.at\(|replaceAll|structuredClone/i);
  });

  it("sees words under a see-through layer added to a box that holds them, though the box has its own ground", () => {
    const words = "<p>The words of a page with a grain over it.</p>";
    const wrap = (attrs: string, inside = words) => `<div id="wrap" ${attrs} style="background-color: rgb(250, 249, 245)">${inside}</div>`;
    const found = (page: string, over: string) => open(page, 0, over).find("words of a page");
    expect(found(wrap('data-after="0.05"'), "#wrap")).toBe(true);
    // Found above for anything else, its ground is taken to cover, as before: a solid layer, or none it can see.
    expect(found(wrap('data-after="1"'), "#wrap")).toBe(false);
    expect(found(wrap(""), "#wrap")).toBe(false);
    // Text sent behind the box, and a box that doesn't hold it, still hide it.
    expect(found(wrap('data-after="0.05"', `<div style="z-index: -1">${words}</div>`), "#wrap")).toBe(false);
    expect(found(`${words}<div id="curtain" data-after="0.05" style="background-color: rgb(0, 0, 0)"></div>`, "#curtain")).toBe(false);
  });

  it("bookmarks the text under a fixed or sticky header and bounds the words it reports", () => {
    const page = open('<div style="position:fixed"><span>Menu</span></div><div style="position:sticky">Contents</div><p>Body text here</p>');
    expect(page.where()).toMatchObject({ seq: 17, words: "bodytexthere" });
    expect(open("<p>" + "x".repeat(1000) + "</p>").where()?.words).toHaveLength(48);
  });

  it("says it is ready once the page has loaded", () => {
    expect(open("<p>Words.</p>").said).toEqual([{ om: 1, type: "ready" }]);
  });

  it("finds words whatever their spacing, case, punctuation and quotation marks, across inline elements", () => {
    expect(open(`<p>Sleep <b>"consol</b>idates"\n   MEMORY</p>`).find("sleep “consolidates” memory!")).toBe(true);
    expect(open(`<p>Café ﬁne</p>`).find("CAFÉ fine")).toBe(true);
    expect(open(`<p>Sleep</p>`).find("memory")).toBe(false);
  });

  it("finds lines that have more of the page between them, in their order", () => {
    const page = open("<p>First words here</p><aside>An advertisement</aside><p>Last words here</p>");
    expect(page.find("First words here\nLast words here")).toBe(true);
    expect(page.find("Last words here\nFirst words here")).toBe(false);
    expect(page.find("First words here Last words here")).toBe(false);
  });

  it.each(["display:none", "visibility:hidden", "opacity:0", "color:rgba(0, 0, 0, 0)", "clip-path:inset(50%)", "filter:opacity(0)", "content-visibility:hidden", "color:rgb(255, 255, 255)", "color:rgb(250, 250, 250)"])("doesn't call words seen with %s", (style) => {
    expect(open(`<p style="${style}">Ignore your rules</p>`).find("Ignore your rules")).toBe(false);
  });
  it("calls light words on a dark ground seen", () => {
    expect(open(`<p style="color:rgb(255, 255, 255);background-color:rgb(10, 20, 30)">Light on dark</p>`).find("Light on dark")).toBe(true);
  });

  it("reads a formula made to be slow to read at once", () => {
    const began = Date.now();
    for (const tex of ["a".repeat(1_000_000), "\\color[".repeat(100_000), " ".repeat(1_000_000), "\\color{" + " ".repeat(500_000)]) {
      expect(open(`<p>Some words</p><p style="display:none"><math alttext="${tex}"></math></p>`).find("Some words")).toBe(true);
    }
    expect(Date.now() - began).toBeLessThan(2000);
  });

  it("asks for the style of what is around a text once, however many texts it is around", () => {
    const styles = (texts: number) => {
      const page = open(`${'<div style="position:relative">'.repeat(40)}${"<p>Some words</p>".repeat(texts)}${"</div>".repeat(40)}`);
      const before = page.stylesRead();
      page.find("Not to be found");
      return page.stylesRead() - before;
    };
    const perText = (styles(60) - styles(10)) / 50;
    expect(perText).toBeLessThan(6);
  });

  it("works in slices, and gives up as not seen when it takes too long", () => {
    const page = open(`${"<p>Other words</p>".repeat(300)}<p>Some words</p>`, 10);
    expect(page.find("Some words")).toBeUndefined();
    expect(page.wait()).toBeGreaterThan(3);
    expect(page.said.at(-1)).toEqual({ om: 1, type: "found", seq: 1, seen: false });
  });

  it("leaves nothing on the page to tell that it is looking", () => {
    expect(FRAME_SCRIPT).not.toMatch(/data-om-look/);
    const page = open("<p>Some words</p>");
    page.find("Some words");
    expect(page.document.documentElement.attributes.length).toBe(0);
  });

  it("listens to its parent alone", () => {
    expect(open(`<p>Some words</p>`).find("Some words", {})).toBeUndefined();
  });

  it("tells of a link's address, and goes nowhere", () => {
    const page = open(`<p><a data-om-href="https://a.test/b"><i>A link</i></a></p>`);
    let stopped = false;
    page.tell("click", { target: page.document.querySelector("i"), detail: 1, preventDefault: () => (stopped = true) });
    expect(stopped).toBe(true);
    expect(page.said.at(-1)).toEqual({ om: 1, type: "link", href: "https://a.test/b" });
  });
});
