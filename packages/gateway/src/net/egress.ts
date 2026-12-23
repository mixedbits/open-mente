import { AsyncLocalStorage } from "node:async_hooks";
import { IncomingMessage } from "node:http";
import { webFetch, type Fetch } from "../library/safe-fetch.ts";

/**
 * Every request the gateway makes to another computer goes through here (PI4, D151), and each says why:
 *
 * - `model_provider`: a model call, or a provider's list of models, to the providers set up (as their addresses say:
 *   a hosted one over https, a local server only once it is set up);
 * - `learner_link`: a page the learner gave (typed, pasted, saved and read again, or listed in a file they gave, as a
 *   course's CSV, SC2a) and its own files, and from such a page its one PDF link on the same site; from the learner's
 *   request only (a route hands down its request: `learnerLinkFetch`);
 * - `art`: the museums' and Wikipedia's APIs and their image hosts;
 * - `prices`: OpenRouter's list of prices;
 * - `plugins`: the published list of plugins, and a plugin the learner adds, from this project's own releases;
 * - `phone`: this gateway's own routes, which grade what a phone sends.
 *
 * A request without a reason, or to a host its reason doesn't allow, is refused and written to the log. Model text
 * never becomes an address: it can only be the words of an art search, sent to the art hosts.
 *
 * `globalThis.fetch` is replaced at startup (`installEgressGate`): what the model libraries send through it is a
 * `model_provider` request, so it reaches the providers' hosts and nothing else.
 */

export type EgressReason = "model_provider" | "learner_link" | "art" | "prices" | "plugins" | "phone";

/** The reasons asked for by name: a learner's link goes through `learnerLinkFetch` instead. */
export type FixedReason = Exclude<EgressReason, "learner_link">;

export class EgressRefused extends Error {
  readonly reason: string;
  readonly host: string;
  constructor(reason: string, host: string, why: string) {
    super(`Outbound request refused (${reason} to ${host}): ${why}`);
    this.name = "EgressRefused";
    this.reason = reason;
    this.host = host;
  }
}

/** The platform's own fetch, kept before the gate takes its place. */
const platformFetch: typeof fetch = globalThis.fetch.bind(globalThis);

/** The art APIs and the hosts their images are on. */
export const ART_HOSTS: ReadonlySet<string> = new Set([
  "api.artic.edu",
  "www.artic.edu",
  "collectionapi.metmuseum.org",
  "images.metmuseum.org",
  "en.wikipedia.org",
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
]);

export const PRICE_HOSTS: ReadonlySet<string> = new Set(["openrouter.ai"]);

/** Where plugins are published, and where it sends on a request for one of its files. */
export const PLUGIN_HOSTS = { releases: "github.com", files: "release-assets.githubusercontent.com" } as const;

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * The origins model calls may reach (scheme, host and port): read again for every model call, so a change in Settings
 * counts at once.
 */
let providerOrigins: () => Promise<Iterable<string>> = async () => [];

/** This gateway's own address, once it listens (the phone's grading goes through its routes). */
let gatewayHost: string | null = null;

/** Provider origins a learner's Setup request may reach besides those set up (a typed address, the local servers). */
const learnerProviderOrigins = new AsyncLocalStorage<string[]>();

function refuse(reason: string, url: URL | null, why: string): never {
  const host = url?.host ?? "(no address)";
  console.error(`[egress] refused a ${reason} request to ${host}: ${why}`);
  throw new EgressRefused(reason, host, why);
}

function urlOf(input: string | URL | Request): URL | null {
  const address = input instanceof Request ? input.url : String(input);
  return URL.canParse(address) ? new URL(address) : null;
}

const originOf = (address: string): string | null => (URL.canParse(address) ? new URL(address).origin : null);

const isFixedReason = (reason: unknown): reason is FixedReason =>
  reason === "model_provider" || reason === "art" || reason === "prices" || reason === "plugins" || reason === "phone";

const httpsOrigins = (hosts: ReadonlySet<string>) => [...hosts].map((host) => `https://${host}`);

/** The origins a reason may reach: the art and price hosts over https only, a provider as it was set up. */
async function allowedOrigins(reason: FixedReason): Promise<Set<string>> {
  if (reason === "art") return new Set(httpsOrigins(ART_HOSTS));
  if (reason === "prices") return new Set(httpsOrigins(PRICE_HOSTS));
  if (reason === "plugins") return new Set(httpsOrigins(new Set(Object.values(PLUGIN_HOSTS))));
  if (reason === "phone") return new Set(gatewayHost ? [`http://${gatewayHost}`] : []);
  return new Set([...(await providerOrigins()), ...(learnerProviderOrigins.getStore() ?? [])]);
}

/** Refused unless the address's origin is one the reason allows (on every redirect too). */
function checkOrigin(reason: FixedReason, url: URL, origins: Set<string>): void {
  if (origins.has(url.origin)) return;
  const hostListed = [...origins].some((origin) => new URL(origin).host === url.host);
  refuse(reason, url, hostListed ? `${url.protocol} isn't allowed` : "the host isn't on this reason's list");
}

function checkReason(reason: unknown, url: URL | null): asserts reason is FixedReason {
  if (isFixedReason(reason)) return;
  if (reason === "learner_link") refuse("learner_link", url, "a learner's link is fetched from the learner's own request only");
  refuse("unnamed", url, "no reason given");
}

function redirectTarget(res: Response, from: URL): URL | null {
  const location = res.headers.get("location");
  if (!REDIRECT_STATUSES.has(res.status) || !location || !URL.canParse(location, from)) return null;
  return new URL(location, from);
}

function methodOf(input: string | URL | Request, init: RequestInit | undefined): string {
  return (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
}

/**
 * The request, following redirects only on the same host and to an allowed origin (so never from https to http): a
 * host on the list can't send the gateway to another (but for a plugin's file, from its release to where the files are). A redirect of a request with a body, or one asked for with
 * `redirect: "manual"`, is handed back as it is; one the caller refused (`redirect: "error"`) is refused.
 */
async function fetchOnSameHost(reason: FixedReason, input: string | URL | Request, url: URL, init: RequestInit | undefined, origins: Set<string>): Promise<Response> {
  let at = url;
  let res = await platformFetch(input, { ...init, redirect: "manual" });
  if (init?.redirect === "manual") return res;
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    const next = redirectTarget(res, at);
    if (!next) return res;
    const toPluginFile = reason === "plugins" && at.host === PLUGIN_HOSTS.releases && next.host === PLUGIN_HOSTS.files;
    if (next.host !== at.host && !toPluginFile) refuse(reason, next, `a redirect from ${at.host} to another host`);
    checkOrigin(reason, next, origins);
    if (init?.redirect === "error") refuse(reason, next, "a redirect the request didn't allow");
    const method = methodOf(input, init);
    if (method !== "GET" && method !== "HEAD") return res;
    await res.body?.cancel().catch(() => {});
    const headers = init?.headers ?? (input instanceof Request ? input.headers : undefined);
    at = next;
    res = await platformFetch(next, { ...init, method, ...(headers ? { headers } : {}), redirect: "manual" });
  }
  refuse(reason, at, "too many redirects");
}

/** One request for a reason: refused unless the reason allows its host. */
export async function gatedFetch(reason: FixedReason, input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = urlOf(input);
  checkReason(reason, url);
  if (!url) refuse(reason, null, "not an address");
  const origins = await allowedOrigins(reason);
  checkOrigin(reason, url, origins);
  return fetchOnSameHost(reason, input, url, init, origins);
}

/** A fetch for one reason, to hand to code that takes one (the art library, the price list, the phone's grading). */
export function egressFetch(reason: FixedReason): typeof fetch {
  return (input, init) => gatedFetch(reason, input, init);
}

/**
 * The way to fetch a page the learner gave, and that page's own files. Called by routes alone, with their own
 * request (`req`): nothing a model drives (a lesson being built, a reply, a clean-up) has one, so none can fetch a
 * page. `transport`: the tests' stand-in for the web.
 */
export function learnerLinkFetch(req: IncomingMessage, transport?: Fetch): Fetch {
  if (!(req instanceof IncomingMessage)) refuse("learner_link", null, "not called from a learner's request");
  const base = transport ?? webFetch({ loopback: process.env.OPENMENTE_TEST_LOCAL_PAGES === "1" });
  const gated: Fetch = (address, init) => {
    const url = urlOf(address);
    if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) refuse("learner_link", url, "not a web address");
    return base(address, init);
  };
  if (base.resolve) gated.resolve = base.resolve;
  if (base.loopback !== undefined) gated.loopback = base.loopback;
  return gated;
}

/**
 * Runs a Setup request with these provider addresses allowed for model calls too: one the learner typed and hasn't
 * saved, or the local servers looked for before any is set up. Only with the learner's request in hand.
 */
export function withLearnerProviders<T>(req: IncomingMessage, baseUrls: (string | undefined)[], run: () => Promise<T>): Promise<T> {
  if (!(req instanceof IncomingMessage)) refuse("model_provider", null, "not called from a learner's request");
  const origins = baseUrls.flatMap((address) => {
    const origin = address ? originOf(address) : null;
    return origin ? [origin] : [];
  });
  return learnerProviderOrigins.run([...(learnerProviderOrigins.getStore() ?? []), ...origins], run);
}

/** Where this gateway listens, for the phone's grading through its own routes. */
export function setGatewayHost(host: string): void {
  gatewayHost = host.toLowerCase();
}

/** A WebSocket the gateway would open to another computer: there are none, so none can be made. */
class NoWebSocket {
  constructor(url: unknown) {
    refuse("unnamed", URL.canParse(String(url)) ? new URL(String(url)) : null, "the gateway opens no WebSockets");
  }
}

/**
 * Puts the gate in place of `globalThis.fetch` (and `WebSocket`), at startup: from then on a fetch that doesn't name
 * a reason is a model call, and reaches only `origins()`, the providers'. Returns how to take it away (tests).
 */
export function installEgressGate(origins: () => Promise<Iterable<string>>): () => void {
  const before = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, providerOrigins };
  providerOrigins = origins;
  globalThis.fetch = (input, init) => gatedFetch("model_provider", input, init);
  globalThis.WebSocket = NoWebSocket as unknown as typeof WebSocket;
  return () => {
    globalThis.fetch = before.fetch;
    globalThis.WebSocket = before.WebSocket;
    providerOrigins = before.providerOrigins;
  };
}
