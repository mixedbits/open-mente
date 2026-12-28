import nacl from "tweetnacl";

/**
 * The launch's token (D152): every request to the gateway's `/api` carries it, so no other program or web page can
 * use the gateway. The desktop app opens the page at `…/#t=<token>`; the page keeps it for this tab (a reload still
 * has it) and takes it out of the address at once. Requests send it as a header; what the page loads as an element
 * (a picture, the saved page's frame), which can't send one, has a key made from it in its address (`withKey`).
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
 * The address of something the page loads as an element (a picture, the saved page's frame), with its key in it: the
 * gateway takes one there for those routes only. Never the token itself (D205): the key opens this one path, for this
 * launch. The gateway makes the same one (`addressKey` in its http.ts). Not WebCrypto, which can't answer at once.
 */
export function withKey(path: string, token: string | null = launchToken): string {
  if (!token || !path.startsWith("/api/")) return path;
  const { pathname } = new URL(path, "http://localhost");
  const hash = nacl.hash(new TextEncoder().encode(`${token}\n${pathname}`));
  const key = [...hash.subarray(0, 32)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${path}${path.includes("?") ? "&" : "?"}t=${key}`;
}

/**
 * A picture's address as it may be kept (in a note, say): a copy of the page's own picture, pasted, has a key in
 * its address; it is taken out, and the address made the page's own path (shown again with the key of the day,
 * `withKey`). Any other address is left as it is.
 */
export function withoutKey(src: string, origin: string): string {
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
