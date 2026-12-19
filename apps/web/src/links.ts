/**
 * Links meant for a new tab ("find it", "Open the original", a museum page, where to get an API key)
 * are opened with `window.open`, from the click, before anything else sees it.
 *
 * In the desktop app the shell plugin puts a script in the page that cancels every click on such a
 * link and asks the app to open it through a permission the app doesn't grant (the page is given no
 * access to the app), so the link did nothing. `window.open` is what the app does hand to the
 * learner's browser (`build_main_window` in the desktop shell). In a browser it opens a tab, as the
 * link itself would.
 *
 * Only a link the app built itself, marked with `appLink`, opens at once (PI7, D156). Any other link (one in text a model
 * wrote, which a page or a document can have told it to write, with the learner's words in its address) opens only
 * after the learner has seen where it goes and said yes (`LinkCheck`), whichever way it is opened: a click, Enter, a
 * middle click or a click with a key held; and it has no right-click menu, whose "Open Link in New Window" would skip the question.
 */

/** The attribute that marks a link the app built itself. Set only by the app's own components, never on a model's text. */
export const APP_LINK = "data-app-link";

/** Spread on a link the app built itself: `<a {...appLink} href=…>`. */
export const appLink = { [APP_LINK]: "" } as const;

/** The event `LinkCheck` listens for: the address of a link to ask about. */
export const CHECK_LINK = "openmente:check-link";

/** What is done with a click on a link. */
export type LinkAction = "open" | "ask" | "leave" | "stop";

/** The parts of a click this looks at. */
interface Press {
  button: number;
  modified: boolean;
  /** A middle click (`auxclick`) rather than a click. */
  aux: boolean;
}

/** The parts of a link this looks at. */
interface LinkFacts {
  fromApp: boolean;
  newTab: boolean;
  /** In a note being written: a click there places the caret. */
  editing: boolean;
  /** Its web address (http or https), or null for anything else. */
  address: string | null;
}

/** A web address, without a name and password (they come before the host, and can be written to be taken for it); null for anything else. */
export function webAddress(href: string | null, base: string): string | null {
  if (href === null || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.username = "";
  url.password = "";
  return url.href;
}

/** A link the app built: as before, a plain click on a new-tab link to the web is opened by the app; anything else is the browser's. */
function appLinkAction(link: LinkFacts, press: Press): LinkAction {
  const plain = !press.aux && press.button === 0 && !press.modified;
  if (!plain || !link.newTab || link.editing || !link.address) return "leave";
  return "open";
}

/**
 * Any other link: never followed as it is. Asked about when it goes to the web; a plain click in a note being written
 * places the caret, and a right click opens no link.
 */
function otherLinkAction(link: LinkFacts, press: Press): LinkAction {
  const plain = !press.aux && press.button === 0 && !press.modified;
  if (link.editing && plain) return "leave";
  if (press.aux && press.button !== 1) return "leave";
  return link.address ? "ask" : "stop";
}

export function linkAction(link: LinkFacts, press: Press): LinkAction {
  return link.fromApp ? appLinkAction(link, press) : otherLinkAction(link, press);
}

/** The link a click is on, if any. */
function linkPressed(e: MouseEvent): HTMLAnchorElement | null {
  const target = e.target as Partial<Element> | null;
  return (target?.closest?.("a[href]") as HTMLAnchorElement | null | undefined) ?? null;
}

function factsOf(a: HTMLAnchorElement): LinkFacts {
  return {
    fromApp: a.hasAttribute(APP_LINK),
    newTab: a.getAttribute("target") === "_blank",
    editing: a.isContentEditable,
    address: webAddress(a.getAttribute("href"), a.baseURI),
  };
}

export function openLinksOutside(doc: Document = document): void {
  const onPress = (e: MouseEvent, aux: boolean) => {
    if (e.defaultPrevented) return;
    const a = linkPressed(e);
    if (!a) return;
    const link = factsOf(a);
    const action = linkAction(link, { button: e.button, modified: e.metaKey || e.ctrlKey || e.shiftKey || e.altKey, aux });
    if (action === "leave") return;
    e.preventDefault();
    e.stopPropagation();
    if (action === "open") window.open(link.address!, "_blank", "noopener,noreferrer");
    if (action === "ask") doc.defaultView?.dispatchEvent(new CustomEvent(CHECK_LINK, { detail: link.address }));
  };
  // While the click is on its way down: the plugin's script listens on the way back up.
  doc.addEventListener("click", (e) => onPress(e, false), true);
  // A middle click opens a link in a new tab without a click event.
  doc.addEventListener("auxclick", (e) => onPress(e, true), true);
  // The system's menu on a link offers to open it in a new window, which the desktop app hands to the browser unasked:
  // on a link that isn't the app's, there is no menu.
  doc.addEventListener(
    "contextmenu",
    (e) => {
      const a = linkPressed(e);
      if (a && !a.hasAttribute(APP_LINK)) e.preventDefault();
    },
    true,
  );
}
