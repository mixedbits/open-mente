import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { MAX_PDF_BYTES } from "../goal/pdf.ts";

/**
 * What stops a request's work when the browser drops it (a tutor's Stop, or the page left): aborted when the
 * connection closes, or at once if it closed already, while the body and the config were being read. (The response
 * says so: the request is done with, and destroyed, once its body has been read, whether or not the browser is there.)
 */
export function abortOnClose(res: ServerResponse): AbortController {
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  if (res.destroyed) abort.abort();
  return abort;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const MAX_BODY = 64 * 1024;

/** `maxBytes` raises the 64 KB limit for the few routes that take files (as base64 JSON). */
export async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, "too_large", "Request body too large.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "bad_json", "Request body is not valid JSON.");
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function hostnameOf(hostHeader: string): string {
  // "127.0.0.1:1234" → "127.0.0.1", "[::1]:1234" → "[::1]"
  return hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : hostHeader.split(":")[0]!;
}

/** The header the app's page, and the gateway's other clients on this computer, send the launch's token in (D152). */
export const TOKEN_HEADER = "x-openmente-token";

/**
 * The routes the page loads as elements (a picture, the saved page's frame), which can't send a header: their token
 * may come in the address instead, as `?t=`. GET only.
 */
const TOKEN_IN_ADDRESS_ROUTES = [
  /^\/api\/art\/[^/]+\/image$/,
  /^\/api\/figures\/[^/]+\/image$/,
  /^\/api\/library\/\d+\/snapshot\/image\/\d+$/,
  /^\/api\/library\/\d+\/original$/,
  // A page of an assignment, kept as a picture (HW1b).
  /^\/api\/assignments\/\d+\/pages\/\d+$/,
  // A photo the phone sent, under a lesson's, a worksheet's, a practice page's or a check's address.
  /^\/api\/.+\/phone\/photo\/[^/]+$/,
];

/** Whether the token in the address is taken for this request. */
function takesTokenInAddress(req: IncomingMessage, url: URL): boolean {
  return req.method === "GET" && TOKEN_IN_ADDRESS_ROUTES.some((route) => route.test(url.pathname));
}

/** The token the request carries: its header, or for an element's route its address. Null when it has none. */
function tokenOf(req: IncomingMessage, url: URL): string | null {
  const header = req.headers[TOKEN_HEADER];
  if (typeof header === "string") return header;
  const inAddress = url.searchParams.get("t");
  if (inAddress !== null && takesTokenInAddress(req, url)) return inAddress;
  return null;
}

/** Compared in constant time: both are hashed first, so their lengths don't matter either. */
export function sameToken(given: string, token: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(given), digest(token));
}

/**
 * The gateway binds to loopback, but other programs on this computer, and web pages in the user's browser, can still
 * send requests to it. Each `/api` request must:
 * - be made to a loopback name (Host), not an attacker's domain (DNS rebinding);
 * - come from the page it was served with, if a browser says where from: Origin, when sent, is this address exactly
 *   (scheme, host and port), and Sec-Fetch-Site, when sent, is `same-origin` or `none` (another site's picture or
 *   script tag sends no Origin, but does send that);
 * - carry the launch's token (D152), which only the app's page and the gateway's own clients have;
 * - be JSON when it changes something (which forces a CORS preflight we never approve).
 */
export function checkLocalRequest(req: IncomingMessage, url: URL, token: string): HttpError | null {
  const host = req.headers.host;
  if (!host || !LOOPBACK_HOSTS.has(hostnameOf(host))) {
    return new HttpError(403, "forbidden_host", "Requests must be made to the local gateway address.");
  }
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) {
    return new HttpError(403, "forbidden_origin", "Cross-site requests are not allowed.");
  }
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") {
    return new HttpError(403, "forbidden_site", "Cross-site requests are not allowed.");
  }
  const given = tokenOf(req, url);
  if (given === null) {
    return new HttpError(401, "token_required", "This request has no key. Open OpenMente from the app.");
  }
  if (!sameToken(given, token)) {
    return new HttpError(403, "wrong_token", "This request's key is wrong. Open OpenMente from the app.");
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const type = req.headers["content-type"] ?? "";
    if (!type.startsWith("application/json")) {
      return new HttpError(415, "json_required", "Send JSON.");
    }
  }
  return null;
}

/** A PDF sent as base64 (requests are JSON), checked to be one of at most 30 MB. */
export function pdfOf(data: string): Buffer {
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_PDF_BYTES) throw new HttpError(413, "too_large", "That PDF is over 30 MB.");
  if (!bytes.subarray(0, 1024).includes("%PDF-")) throw new HttpError(400, "invalid", "That file isn't a PDF.");
  return bytes;
}
