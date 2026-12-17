import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/**
 * Every request a saved page leads to goes through here (OV2, D135): the page, its figures, styles, pictures and
 * fonts. A page can name any address, so none may be on this computer or a private network: not by name, not by what
 * the name resolves to, and not by a redirect. The connection is made to the address that was checked, so a name that
 * resolves to something else a moment later changes nothing.
 */

/** The addresses a name stands for. */
export type Resolve = (host: string) => Promise<string[]>;

export interface FetchInit {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  redirect?: "manual";
  /** The checked addresses to connect to. */
  addresses?: string[];
}

/** How a page is downloaded. Tests replace it: names are then looked up only when it has a `resolve`. */
export interface Fetch {
  (url: string, init?: FetchInit): Promise<Response>;
  resolve?: Resolve;
  /** Pages on this computer itself can be fetched: for the end-to-end tests, which serve their own. */
  loopback?: boolean;
}

export type DownloadProblem = "link" | "protocol" | "private" | "timeout" | "unreachable" | "stopped" | "too_large";

export class DownloadError extends Error {
  readonly problem: DownloadProblem;
  constructor(problem: DownloadProblem) {
    super(`Download failed: ${problem}`);
    this.problem = problem;
  }
}

const MAX_REDIRECTS = 5;

// --- Which addresses are public ---

const PRIVATE_NAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/;

function isPublicIPv4(address: string): boolean {
  const [a, b, c] = address.split(".").map(Number) as [number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  // (198.18.0.0/15 is let through: some VPN and proxy programs answer every name with an address from it.)
  return !(a === 192 && b === 0 && c === 0);
}

/** An IPv6 address as its eight numbers. */
function groupsOf(address: string): number[] {
  // The URL parser writes every spelling of an address the same way, with no dotted part.
  const plain = new URL(`http://[${address.replace(/%.*$/, "")}]`).hostname.slice(1, -1);
  const [head, tail] = plain.split("::") as [string, string | undefined];
  const numbers = (part: string | undefined) => (part ? part.split(":").map((g) => Number.parseInt(g, 16)) : []);
  const start = numbers(head);
  if (tail === undefined) return start;
  const end = numbers(tail);
  return [...start, ...new Array<number>(8 - start.length - end.length).fill(0), ...end];
}

function isPublicIPv6(address: string): boolean {
  const g = groupsOf(address);
  // An IPv4 address as a network without IPv4 writes it (64:ff9b::/96): the address inside decides.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isPublicIPv4([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join("."));
  }
  // Public addresses start with 2 or 3; those that wrap an IPv4 address in a tunnel (2001:0::, 2002::) don't count.
  const global = g[0]! >= 0x2000 && g[0]! <= 0x3fff;
  return global && g[0] !== 0x2002 && !(g[0] === 0x2001 && g[1] === 0);
}

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPublicIPv4(address);
  return version === 6 && isPublicIPv6(address);
}

const isLoopback = (host: string) => host === "localhost" || host === "::1" || (isIP(host) === 4 && host.startsWith("127."));

const bareHost = (hostname: string) => hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

/** A host that by its name alone is on this computer or a private network. */
function isPrivateHost(host: string): boolean {
  if (isIP(host)) return !isPublicAddress(host);
  return !host.includes(".") || PRIVATE_NAMES.test(host);
}

/** The addresses to connect to for a URL, each of them checked; none when names aren't looked up (a test's `Fetch`). */
async function checkedAddresses(url: URL, fetchImpl: Fetch, trustedHost: string | undefined): Promise<string[]> {
  const host = bareHost(url.hostname);
  const local = fetchImpl.loopback === true && isLoopback(host);
  const trusted = local || url.host === trustedHost;
  if (isPrivateHost(host) && !trusted) throw new DownloadError("private");
  if (isIP(host)) return [host];
  if (!fetchImpl.resolve) return [];
  const addresses = await fetchImpl.resolve(host).catch(() => []);
  if (addresses.length === 0) throw new DownloadError("unreachable");
  const allowed = local ? isLoopback : isPublicAddress;
  if (!addresses.every(allowed)) throw new DownloadError("private");
  return addresses;
}

// --- The request itself ---

const systemResolve: Resolve = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

function unpacked(res: IncomingMessage): Readable {
  const unpackers = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };
  const unpacker = unpackers[(res.headers["content-encoding"] ?? "").toLowerCase() as keyof typeof unpackers]?.();
  if (!unpacker) return res;
  // An error on either side ends both; whoever reads the body is told.
  pipeline(res, unpacker, () => {});
  return unpacker;
}

function toResponse(res: IncomingMessage): Response {
  const headers = new Headers();
  for (const name of ["content-type", "location"] as const) {
    const value = res.headers[name];
    if (value) headers.set(name, value);
  }
  const status = res.statusCode ?? 0;
  if ([204, 205, 304].includes(status)) {
    res.resume();
    return new Response(null, { status, headers });
  }
  return new Response(Readable.toWeb(unpacked(res)) as ReadableStream<Uint8Array>, { status, headers });
}

/** One request to one address, which is asked for the URL's host. */
function requestFrom(address: string, url: URL, init: FetchInit): Promise<Response> {
  const secure = url.protocol === "https:";
  const host = bareHost(url.hostname);
  return new Promise((resolve, reject) => {
    const req = (secure ? httpsRequest : httpRequest)(
      {
        host: address,
        port: url.port || (secure ? 443 : 80),
        path: url.pathname + url.search,
        headers: { ...init.headers, host: url.host, "accept-encoding": "gzip, deflate, br" },
        ...(init.signal ? { signal: init.signal } : {}),
        // The certificate has to be the named host's.
        ...(secure && !isIP(host) ? { servername: host } : {}),
      },
      (res) => {
        try {
          resolve(toResponse(res));
        } catch (err) {
          res.destroy();
          reject(err as Error);
        }
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** The checked addresses in turn, until one answers. */
async function requestPinned(url: string, init: FetchInit = {}): Promise<Response> {
  let failure: unknown = new Error("No address to connect to");
  for (const address of (init.addresses ?? []).slice(0, 3)) {
    try {
      return await requestFrom(address, new URL(url), init);
    } catch (err) {
      failure = err;
      if (init.signal?.aborted) break;
    }
  }
  throw failure;
}

/** The app's own way to fetch from the web. */
export function webFetch(options: { loopback?: boolean } = {}): Fetch {
  const fetchImpl: Fetch = (url, init) => requestPinned(url, init);
  fetchImpl.resolve = systemResolve;
  fetchImpl.loopback = options.loopback ?? false;
  return fetchImpl;
}

/** A response's body, or null when it is larger than `max` (the rest isn't read). */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const body = res.body?.getReader();
  for (;;) {
    const next = await body?.read();
    if (!next || next.done) break;
    size += next.value.length;
    if (size > max) {
      await body?.cancel().catch(() => {});
      return null;
    }
    parts.push(next.value);
  }
  return Buffer.concat(parts, size);
}

/** The work's result, or an error as soon as the signal fires, whether or not the work listens to it. */
function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DownloadError("timeout"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export interface DownloadOptions {
  accept: string;
  maxBytes: number;
  signal: AbortSignal;
  /** Whether a body of this content type is wanted: otherwise it isn't read. */
  wanted: (type: string) => boolean;
  /** A host (with its port) that is fetched from even though its name says it is private. */
  trustedHost?: string | undefined;
}

export interface Download {
  /** Where it came from in the end, after any redirects. */
  url: string;
  ok: boolean;
  status: number;
  /** The content-type header, in small letters. */
  type: string;
  /** Null when the answer was an error, or not of a wanted type. */
  bytes: Uint8Array | null;
}

/** An http(s) URL, without a name or password in it. */
export function webUrl(address: string, base?: string): URL {
  if (!URL.canParse(address, base)) throw new DownloadError("link");
  const url = new URL(address, base);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new DownloadError("protocol");
  url.username = "";
  url.password = "";
  return url;
}

/** The address a response sends on to, or null when it isn't a redirect. */
function redirectOf(res: Response, from: URL): URL | null {
  const location = res.headers.get("location");
  if (![301, 302, 303, 307, 308].includes(res.status) || !location) return null;
  return webUrl(location, from.href);
}

async function follow(start: URL, options: DownloadOptions, fetchImpl: Fetch): Promise<Download> {
  const headers = { "user-agent": "Mozilla/5.0 (compatible; reader)", accept: options.accept };
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const addresses = await checkedAddresses(url, fetchImpl, options.trustedHost);
    const res = await fetchImpl(url.href, { headers, signal: options.signal, redirect: "manual", addresses }).catch(() => {
      throw new DownloadError(options.signal.aborted ? "timeout" : "unreachable");
    });
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const answer = { url: url.href, ok: res.ok, status: res.status, type };
    if (res.ok && options.wanted(type)) {
      const bytes = await readCapped(res, options.maxBytes).catch(() => {
        throw new DownloadError("stopped");
      });
      if (!bytes) throw new DownloadError("too_large");
      return { ...answer, bytes };
    }
    await res.body?.cancel().catch(() => {});
    const next = redirectOf(res, url);
    if (!next) return { ...answer, bytes: null };
    url = next;
  }
  throw new DownloadError("unreachable");
}

/** Downloads one file from the web. Nothing about the learner is sent. Throws a `DownloadError`. */
export async function download(address: string, options: DownloadOptions, fetchImpl: Fetch = webFetch()): Promise<Download> {
  return orAborted(follow(webUrl(address), options, fetchImpl), options.signal);
}
