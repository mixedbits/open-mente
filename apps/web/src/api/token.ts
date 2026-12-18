/**
 * The launch's token (D152): every request to the gateway's `/api` carries it, so no other program or web page can
 * use the gateway. The desktop app opens the page at `…/#t=<token>`; the page keeps it for this tab (a reload still
 * has it) and takes it out of the address at once. Requests send it as a header; what the page loads as an element
 * (a picture, the saved page's frame), which can't send one, has it in its address (`withToken`).
 */

export const TOKEN_HEADER = "x-openmente-token";
const KEPT_AS = "openmente-token";

/** What reading the token needs of the window. */
export interface TokenPlace {
  location: Pick<Location, "hash" | "pathname" | "search">;
  history: Pick<History, "state" | "replaceState">;
  sessionStorage: Pick<Storage, "getItem" | "setItem">;
}

let launchToken: string | null = null;

/** The token the page was opened with, kept for the tab and taken out of the address; or the one kept before. */
export function readToken(place: TokenPlace): string | null {
  const given = new URLSearchParams(place.location.hash.slice(1)).get("t");
  if (!given) return place.sessionStorage.getItem(KEPT_AS);
  place.sessionStorage.setItem(KEPT_AS, given);
  place.history.replaceState(place.history.state, "", place.location.pathname + place.location.search);
  return given;
}

/** Whether a request is to this gateway's API (the page's own address, under `/api/`). */
function isApiRequest(input: RequestInfo | URL, origin: string): boolean {
  const address = input instanceof Request ? input.url : String(input);
  const url = new URL(address, origin);
  return url.origin === origin && url.pathname.startsWith("/api/");
}

/** `fetch`, with the token sent along on every request to this gateway's API, and on nothing else. */
export function fetchWithToken(platformFetch: typeof fetch, token: string, origin: string): typeof fetch {
  return (input, init) => {
    if (!isApiRequest(input, origin)) return platformFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(TOKEN_HEADER, token);
    return platformFetch(input, { ...init, headers });
  };
}

/** Run once, before anything else: reads the token and has every `fetch` of the page's send it. */
export function startWithToken(): void {
  launchToken = readToken(window);
  if (launchToken) window.fetch = fetchWithToken(window.fetch.bind(window), launchToken, window.location.origin);
}

/**
 * The address of something the page loads as an element (a picture, the saved page's frame), with the token in it:
 * the gateway takes it there for those routes only. The page sends no Referer, so the address goes nowhere else.
 */
export function withToken(path: string, token: string | null = launchToken): string {
  if (!token || !path.startsWith("/api/")) return path;
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}t=${encodeURIComponent(token)}`;
}

/**
 * A picture's address as it may be kept (in a note, say): a copy of the page's own picture, pasted, has the token in
 * its address; it is taken out, and the address made the page's own path (shown again with the token of the day,
 * `withToken`). Any other address is left as it is.
 */
export function withoutToken(src: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(src, origin);
  } catch {
    return src;
  }
  if (url.origin !== origin || !url.pathname.startsWith("/api/")) return src;
  url.searchParams.delete("t");
  return url.pathname + url.search;
}
