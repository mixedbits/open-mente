import { handleGoalPlugins } from "./api/plugin-goals.ts";
import { handlePlugins } from "./api/plugins.ts";
import type { PluginHost } from "./plugins/host.ts";
import type { PluginShelf } from "./plugins/shelf.ts";
import { sendPlaneFrame } from "./plugins/plane-frame.ts";
import { handleUpdates } from "./api/updates.ts";
import type { PluginCatalogue } from "./plugins/catalogue.ts";
import type { UpdateChoices } from "./plugins/choices.ts";
import { sendPluginFrame } from "./plugins/frame.ts";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { handlePhone } from "./api/phone.ts";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { ZodError, z } from "zod";
import { checkLocalRequest, HttpError } from "./api/http.ts";
import { handleLearner, type LearnerDeps } from "./api/learner.ts";
import { handlePlan } from "./api/plan.ts";
import { handlePractice, type PracticeDeps } from "./api/practice.ts";
import { handleWorksheets } from "./api/worksheets.ts";
import { handleSession, type SessionDeps } from "./api/session.ts";
import { handleQueue } from "./api/queue.ts";
import { handleSetup, type SetupDeps } from "./api/setup.ts";
import { handleUsage, type UsageDeps } from "./api/usage.ts";
import { handleArt, type ArtDeps } from "./api/art.ts";
import { handleAssessments, type AssessmentDeps } from "./api/assessments.ts";
import { handleStanding, type StandingDeps } from "./api/standing.ts";
import { handleLibrary } from "./api/library.ts";
import { handleCourseResources } from "./api/course-resources.ts";
import { handleCopyChanges } from "./api/copy-changes.ts";
import { handleNotes } from "./api/notes.ts";
import { handleAssignments } from "./api/assignments.ts";
import { handleGraphs } from "./api/graphs.ts";
import { handleReportCards } from "./api/report-cards.ts";
import { handleSpace } from "./api/space.ts";
import { handleGoalTutor } from "./api/goal-tutor.ts";
import { handleSketchbook } from "./api/sketchbook.ts";
import { handleAdvisor } from "./api/advisor.ts";
import { handleDocument } from "./api/document.ts";
import { DRAWINGS_MAX, drawingsIn } from "./draw/drawings.ts";
import { geometryToMove, readFrame, readMoves } from "./draw/geometry.ts";
import { handleExplanations } from "./api/explanations.ts";
import { handleConnections, type ConnectionsApiDeps } from "./api/connections.ts";
import { handleRecords } from "./api/records.ts";
import { handlePrompts } from "./api/prompts.ts";
import { handlePromptSettings } from "./api/prompt-settings.ts";
import { handleCalendar, handleStudyPlan } from "./api/calendar.ts";
import { APP_CSP } from "./net/csp.ts";
import type { Verifier } from "./verify/verifier.ts";

export const VERSION = "0.15.1";

export interface GatewayOptions extends SetupDeps, LearnerDeps, PracticeDeps, SessionDeps, UsageDeps, ArtDeps, AssessmentDeps, StandingDeps, ConnectionsApiDeps {
  /** Directory holding the built web UI. When absent, only the API is served. */
  webDir?: string;
  plugins?: PluginHost;
  /** The plugins on this computer, to be removed from it. */
  pluginShelf?: PluginShelf;
  pluginCatalogue?: PluginCatalogue;
  /** Where a plugin's figure has its Python run (D198). */
  figurePython?: Verifier;
  updateChoices?: UpdateChoices;
  /** Links for answering a lesson from a phone (PH1). Without one, that isn't offered. */
  phone?: import("./phone/phone.ts").PhoneLinks;
  /** The launch's token (D152): every `/api` request must carry it. */
  token: string;
  /** The tests' stand-in for the web when a learner's link is read (RD1); the gateway itself has none (D151). */
  fetchPage?: import("./library/reader.ts").Fetch;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // Module workers (pdf.js) are .mjs; browsers refuse a module served with another type.
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};

function runtimeName(): string {
  return "Bun" in globalThis ? "bun" : "node";
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": MIME[".json"], "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** Resolve a URL path inside webDir; returns null if it escapes the directory. */
export function resolveStaticPath(webDir: string, urlPath: string): string | null {
  const root = resolve(webDir);
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const target = resolve(root, "." + normalize("/" + decoded));
  return target === root || target.startsWith(root + sep) ? target : null;
}

/**
 * The app's pages are sent with its policy (D151): they reach this gateway and nothing else. And with no Referer
 * (D152): a picture's address has a key (D205).
 */
const PAGE_HEADERS = { "content-security-policy": APP_CSP, "referrer-policy": "no-referrer" };

function pagePolicy(file: string): Record<string, string> {
  if (extname(file) !== ".html") return {};
  return PAGE_HEADERS;
}

async function serveStatic(webDir: string, urlPath: string, res: ServerResponse): Promise<void> {
  const candidate = resolveStaticPath(webDir, urlPath);
  if (candidate === null) {
    res.writeHead(400).end("Bad request");
    return;
  }
  let file = candidate;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    // SPA fallback: unknown routes without a file extension get index.html.
    if (extname(urlPath) !== "") {
      res.writeHead(404).end("Not found");
      return;
    }
    file = join(resolve(webDir), "index.html");
  }
  try {
    const body = await readFile(file);
    const isIndex = file.endsWith("index.html");
    res.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      "cache-control": isIndex ? "no-store" : "public, max-age=31536000, immutable",
      ...pagePolicy(file),
    });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
}

async function handle(opts: GatewayOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (req.method === "GET" && url.pathname === "/interactive/plane") return sendPlaneFrame(res);
  if (req.method === "GET" && url.pathname.startsWith("/interactive/plugin/")) return sendPluginFrame(opts.plugins, url.pathname.slice("/interactive/plugin/".length), res);
  if (url.pathname.startsWith("/api/")) {
    const blocked = checkLocalRequest(req, url, opts.token);
    if (blocked) throw blocked;
    if (url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, version: VERSION, runtime: runtimeName() });
      return;
    }
    if (url.pathname.startsWith("/api/setup/") && (await handleSetup(opts, req, res, url.pathname))) return;
    // Drawings made by code (LR4): the lines of a lesson's or problem's draw block, drawn. No model, nothing stored.
    if (url.pathname === "/api/drawings" && req.method === "GET") {
      sendJson(res, 200, { drawings: drawingsIn(url.searchParams.get("block") ?? "", DRAWINGS_MAX - drawingsIn(url.searchParams.get("before") ?? "").length) });
      return;
    }
    // A geometry figure (GM1): a geometry block's statements, drawn; null when nothing in it can be. No model, nothing stored.
    // With its free points, to drag (GM4); `points` the ones moved, `frame` the frame it was first drawn in.
    if (url.pathname === "/api/drawings/geometry" && req.method === "GET") {
      const moves = readMoves(url.searchParams.get("points") ?? "");
      const frame = readFrame(url.searchParams.get("frame") ?? "");
      sendJson(res, 200, geometryToMove(url.searchParams.get("block") ?? "", moves, frame));
      return;
    }
    if (await handlePlugins(opts.store, opts.plugins, opts.pluginShelf, opts.pluginCatalogue, opts.figurePython, req, res, url.pathname)) return;
    if (await handleGoalPlugins(opts.store, opts.plugins, opts.pluginShelf, opts.pluginCatalogue, opts.updateChoices, req, res, url.pathname)) return;
    if (await handleUpdates(opts.updateChoices, opts.pluginCatalogue, { store: opts.store, host: opts.plugins, shelf: opts.pluginShelf }, VERSION, req, res, url.pathname)) return;
    if (await handlePlan(opts, req, res, url.pathname)) return;
    if (await handlePractice(opts, req, res, url.pathname)) return;
    if (await handleWorksheets(opts, req, res, url.pathname)) return;
    if (await handlePhone(opts, req, res, url.pathname)) return;
    if (await handleSession(opts, req, res, url.pathname)) return;
    if (await handleQueue(opts, req, res, url.pathname)) return;
    if (await handleUsage(opts, req, res, url)) return;
    if (await handleArt(opts, req, res, url.pathname)) return;
    if (await handleAssessments(opts, req, res, url.pathname)) return;
    if (await handleStanding(opts, req, res, url.pathname)) return;
    if (await handleSpace(opts, req, res, url.pathname)) return;
    if (await handleGoalTutor(opts, req, res, url.pathname)) return;
    if (await handleSketchbook(opts, req, res, url.pathname)) return;
    if (await handleAdvisor(opts, req, res, url.pathname)) return;
    if (await handleDocument(opts, req, res, url.pathname)) return;
    if (await handleCopyChanges(opts, req, res, url.pathname)) return;
    if (await handleLibrary(opts, req, res, url.pathname)) return;
    if (await handleCourseResources(opts, req, res, url.pathname)) return;
    if (await handleNotes(opts, req, res, url)) return;
    if (await handleAssignments(opts, req, res, url)) return;
    if (await handleGraphs(opts, req, res, url.pathname)) return;
    if (await handleReportCards(opts, req, res, url.pathname)) return;
    if (await handleExplanations(opts, req, res, url.pathname)) return;
    if (await handleConnections(opts, req, res, url.pathname)) return;
    if (await handleRecords(opts, req, res, url)) return;
    if (await handlePrompts(opts, req, res, url)) return;
    if (await handlePromptSettings(opts, req, res, url.pathname)) return;
    if (await handleCalendar(opts, req, res, url.pathname)) return;
    if (await handleStudyPlan(opts, req, res, url.pathname)) return;
    if (await handleLearner(opts, req, res, url.pathname)) return;
    sendJson(res, 404, { ok: false, error: "not_found" });
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end("Method not allowed");
    return;
  }
  if (!opts.webDir) {
    res.writeHead(200, { "content-type": MIME[".html"], ...PAGE_HEADERS });
    res.end("<!doctype html><title>OpenMente</title><p>OpenMente gateway is running. No web UI configured.</p>");
    return;
  }
  await serveStatic(opts.webDir, url.pathname, res);
}

export function createGateway(opts: GatewayOptions): Server {
  return createServer((req, res) => {
    handle(opts, req, res).catch((err: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        sendJson(res, err.status, { ok: false, error: err.code, message: err.message });
      } else if (err instanceof ZodError) {
        sendJson(res, 400, { ok: false, error: "invalid_request", message: z.prettifyError(err) });
      } else {
        console.error("[gateway] request failed", err);
        sendJson(res, 500, { ok: false, error: "internal", message: "Something went wrong in the gateway." });
      }
    });
  });
}

/** Start listening on 127.0.0.1. Port 0 picks a free port. Resolves with the bound port. */
export function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolvePort, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        reject(new Error("unexpected server address"));
        return;
      }
      resolvePort(addr.port);
    });
  });
}
