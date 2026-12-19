import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_LINK, CHECK_LINK, linkAction, openLinksOutside, webAddress } from "./links.ts";

// Links that open at once, and links asked about first (PI7): only the app's own open at once.

afterEach(() => vi.unstubAllGlobals());

const BASE = "http://127.0.0.1:18790/";
const plain = { button: 0, modified: false, aux: false };
const middle = { button: 1, modified: false, aux: true };
const right = { button: 2, modified: false, aux: true };
const withKey = { button: 0, modified: true, aux: false };
const web = "https://evil.example/x?q=my+private+words";
const modelLink = { fromApp: false, newTab: true, editing: false, address: web };
const appLink = { fromApp: true, newTab: true, editing: false, address: "https://console.example/keys" };

describe("what a click on a link does", () => {
  it("opens the app's own new-tab links at once, and leaves any other press of them to the browser, as before", () => {
    expect(linkAction(appLink, plain)).toBe("open");
    expect(linkAction(appLink, withKey)).toBe("leave");
    expect(linkAction(appLink, middle)).toBe("leave");
    expect(linkAction({ ...appLink, newTab: false }, plain)).toBe("leave");
  });

  it("asks before opening any other link, however it is pressed: a click, Enter (a click too), a middle click, a click with a key held", () => {
    for (const press of [plain, middle, withKey]) expect(linkAction(modelLink, press)).toBe("ask");
    expect(linkAction({ ...modelLink, newTab: false }, plain)).toBe("ask");
  });

  it("stops a link that isn't to the web, and lets a right click be", () => {
    expect(linkAction({ ...modelLink, address: null }, plain)).toBe("stop");
    expect(linkAction(modelLink, right)).toBe("leave");
  });

  it("lets a plain click in a note being written place the caret, but asks about a link opened from there another way", () => {
    expect(linkAction({ ...modelLink, editing: true }, plain)).toBe("leave");
    expect(linkAction({ ...modelLink, editing: true }, withKey)).toBe("ask");
    expect(linkAction({ ...modelLink, editing: true }, middle)).toBe("ask");
  });

  it("reads a web address, without a name and password, and nothing else", () => {
    expect(webAddress("https://user:pw@evil.example/a", BASE)).toBe("https://evil.example/a");
    expect(webAddress("/api/goals", BASE)).toBe("http://127.0.0.1:18790/api/goals");
    for (const href of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "http://[bad", null]) expect(webAddress(href, BASE)).toBeNull();
  });
});

/** A link, as much of one as the listener reads. */
function anchor(attrs: Record<string, string>, editing = false) {
  return {
    hasAttribute: (name: string) => name in attrs,
    getAttribute: (name: string) => attrs[name] ?? null,
    isContentEditable: editing,
    baseURI: BASE,
  };
}

/** A document that records its listeners, and a click on `link` to send it. */
function page() {
  const listeners = new Map<string, (e: unknown) => void>();
  const asked: string[] = [];
  const view = { dispatchEvent: (e: CustomEvent<string>) => (e.type === CHECK_LINK && asked.push(e.detail), true) };
  const doc = { addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn), defaultView: view } as unknown as Document;
  const press = (type: "click" | "auxclick" | "contextmenu", link: ReturnType<typeof anchor>, button = type === "click" ? 0 : 1) => {
    const e = { target: { closest: () => link }, button, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    listeners.get(type)!(e);
    return e;
  };
  return { doc, asked, press };
}

describe("the listener on the page", () => {
  it("opens the app's link with window.open, and hands any other link to the question", () => {
    const open = vi.fn();
    vi.stubGlobal("window", { open });
    vi.stubGlobal("CustomEvent", function (this: object, type: string, init: { detail: string }) {
      Object.assign(this, { type, ...init });
    });
    const { doc, asked, press } = page();
    openLinksOutside(doc);

    const own = press("click", anchor({ href: "https://console.example/keys", target: "_blank", [APP_LINK]: "" }));
    expect(open).toHaveBeenCalledWith("https://console.example/keys", "_blank", "noopener,noreferrer");
    expect(own.preventDefault).toHaveBeenCalled();

    const theirs = press("click", anchor({ href: web, target: "_blank", rel: "noopener" }));
    expect(theirs.preventDefault).toHaveBeenCalled();
    const middleClick = press("auxclick", anchor({ href: web }));
    expect(middleClick.preventDefault).toHaveBeenCalled();
    expect(asked).toEqual([web, web]);
    expect(open).toHaveBeenCalledTimes(1);

    // A made-up mark isn't the app's: the attribute must be there.
    press("click", anchor({ href: web, target: "_blank", "data-app": "" }));
    expect(asked).toHaveLength(3);
  });

  it("gives a link that isn't the app's no right-click menu (its Open Link in New Window would skip the question), and leaves the app's own", () => {
    const { doc, asked, press } = page();
    openLinksOutside(doc);
    expect(press("contextmenu", anchor({ href: web, target: "_blank" }), 2).preventDefault).toHaveBeenCalled();
    expect(press("contextmenu", anchor({ href: "https://console.example/keys", target: "_blank", [APP_LINK]: "" }), 2).preventDefault).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
  });
});
