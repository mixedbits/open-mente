import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { PLUGIN_CONTRACTS, PLUGIN_MESSAGE_BYTES, readWidget, WIDGET_CHARS, type Data, type PluginManifest, type PluginRequest } from "@openmente/plugin-sdk";
import type { Store } from "../state/store.ts";
import { workerCommand } from "./confine.ts";

const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/).refine((name) => !Object.hasOwn(Object.prototype, name));
const tool = z.strictObject({
  name: identifier,
  description: z.string().min(1).max(400),
  arguments: z.record(identifier, z.enum(["number", "string", "boolean"])).refine((fields) => Object.keys(fields).length <= 12),
  givesAnswer: z.boolean(),
});
const kind = z.strictObject({ name: identifier, help: z.string().min(1).max(800), tasks: z.array(identifier).max(8), asks: z.boolean().optional(), asking: z.string().min(1).max(900).optional(), beside: z.string().min(1).max(900).optional() });
export const manifestSchema = z.strictObject({
  contract: z.literal(PLUGIN_CONTRACTS),
  id: identifier,
  title: z.string().min(1).max(80),
  subjects: z.array(z.string().min(1).max(60)).min(1).max(12),
  about: z.string().min(1).max(240).optional(),
  guidance: z.string().max(1000).optional(),
  facts: z.boolean().optional(),
  checks: z.boolean().optional(),
  tools: z.array(tool).max(8).optional(),
  kinds: z.array(kind).max(8).optional(),
  start: z.strictObject({ label: z.string().min(1).max(24), block: z.string().max(WIDGET_CHARS) }).optional(),
  exercises: z.strictObject({ kind: identifier, task: identifier, topics: z.array(z.string().min(3).max(40)).min(1).max(120) }).optional(),
}).refine((manifest) => [manifest.tools, manifest.kinds].every((entries) =>
  !entries || new Set(entries.map((entry) => entry.name)).size === entries.length,
)).refine(({ contract, kinds, start }) => contract >= 2 || (!start && !kinds?.some((each) => each.asks !== undefined || each.beside !== undefined || each.asking !== undefined)))
  .refine(({ id, kinds, start }) => {
    const shown = start && readWidget(start.block);
    return !start || (shown?.plugin === id && kinds?.some(({ name }) => name === shown.kind) === true);
  })
  .refine(({ contract, kinds, exercises }) => !exercises || (contract >= 3 && kinds?.some(({ name, tasks }) => name === exercises.kind && tasks.includes(exercises.task)) === true));

export type ReviewedPlugin = {
  manifest: PluginManifest;
  /** Absolute path selected by the host. Requests never provide paths or programs. */
  worker: string;
  /** The program its figures run on the page, in a sealed frame, and the hash its publisher signed. */
  frame?: { file: string; sha256?: string };
  verify?: () => Promise<void>;
  version?: string;
};

const WORKER_TIMEOUT = 2000;
/** What a figure asks may take longer: the learner made a move and waits for the answer, and no model does. */
const ASK_TIMEOUT = 6000;
// Explicit, learner-triggered analysis from a standalone figure. Keep
// the other three workers available for interactive calls.
const ANALYSIS_TIMEOUT = 120_000;
/** The largest program a frame is given, in bytes. */
export const MOST_FRAME = 2 * 1024 * 1024;
const MAX_WORKERS = 4;
/** Calls waiting for a worker: past these a plugin is asked for more than it is ever needed for. */
const MAX_WAITING = 60;
/** How long a call waits for its turn: a learner waiting for a reply isn't kept long for what only adds to it. */
const WAIT = { urgent: 3000, other: 20_000 };
/** A plugin that failed this often in a row is left alone for a while, so that it doesn't slow every reply. */
const FAILURES = 3;
const REST = 5 * 60_000;

interface Waiter {
  urgent: boolean;
  start: () => void;
}

/** A separate, short-lived process for a reviewed worker, held to its own folder where the system can (`confine.ts`). */
export class PluginHost {
  #plugins = new Map<string, ReviewedPlugin>();
  #running = 0;
  #analyzing = false;
  #waiting: Waiter[] = [];
  #failed = new Map<string, { times: number; at: number }>();
  #next = 1;
  constructor(entries: readonly ReviewedPlugin[] = []) {
    for (const entry of entries) this.install(entry);
  }

  install(entry: ReviewedPlugin): void {
    const manifest = manifestSchema.parse(entry.manifest) as PluginManifest;
    if (!isAbsolute(entry.worker) || (entry.frame && !isAbsolute(entry.frame.file))) throw new Error("A reviewed worker needs an absolute path.");
    this.#plugins.set(manifest.id, { ...entry, manifest });
    this.#failed.delete(manifest.id);
  }

  remove(id: string): void {
    this.#plugins.delete(id);
  }

  list(): PluginManifest[] {
    return [...this.#plugins.values()].map(({ manifest }) => manifest);
  }

  versionOf(id: string): string {
    return this.#plugins.get(id)?.version ?? "";
  }

  hasFrame(id: string): boolean {
    return this.#plugins.get(id)?.frame !== undefined;
  }

  /** The program of its frame. What is read is what is checked, so a file changed since the app started is never run. */
  async frameOf(id: string): Promise<string | undefined> {
    const frame = this.#plugins.get(id)?.frame;
    const bytes = frame && (await readFile(frame.file).catch(() => undefined));
    if (!bytes || bytes.length > MOST_FRAME) return undefined;
    if (frame.sha256 !== undefined && createHash("sha256").update(bytes).digest("hex") !== frame.sha256) return undefined;
    return bytes.toString("utf8");
  }

  /** Whether the plugin failed too often just now to be asked again yet. */
  resting(id: string): boolean {
    const failed = this.#failed.get(id);
    return failed !== undefined && failed.times >= FAILURES && Date.now() - failed.at < REST;
  }

  /** A worker's turn, when there is one: the urgent first, then in the order they came. It rejects when stopped or kept too long. */
  #turn(urgent: boolean, signal?: AbortSignal): Promise<void> {
    if (this.#running < MAX_WORKERS) {
      this.#running++;
      return Promise.resolve();
    }
    if (this.#waiting.length >= MAX_WAITING) return Promise.reject(new Error("Plugin workers are busy."));
    return new Promise((resolve, reject) => {
      const leave = (error: Error) => {
        this.#waiting = this.#waiting.filter((each) => each !== waiter);
        done();
        reject(error);
      };
      const stopped = () => leave(new Error("Plugin request was canceled."));
      const timer = setTimeout(() => leave(new Error("Plugin workers are busy.")), urgent ? WAIT.urgent : WAIT.other);
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stopped);
      };
      const waiter: Waiter = { urgent, start: () => (done(), resolve()) };
      signal?.addEventListener("abort", stopped, { once: true });
      const behind = urgent ? this.#waiting.findIndex((each) => !each.urgent) : -1;
      if (behind < 0) this.#waiting.push(waiter);
      else this.#waiting.splice(behind, 0, waiter);
    });
  }

  /** `urgent`: a learner is waiting for the reply this is for. */
  async call(pluginId: string, operation: PluginOperation, signal?: AbortSignal, urgent: boolean = false): Promise<Data> {
    const plugin = this.#plugins.get(pluginId);
    if (!plugin) throw new Error("Plugin is unavailable.");
    if (!allows(plugin.manifest, operation)) throw new Error("Plugin does not offer this operation.");
    if (this.resting(pluginId)) throw new Error("Plugin failed too often just now.");
    const id = this.#next++;
    const input = JSON.stringify({ ...operation, id }) + "\n";
    if (Buffer.byteLength(input) > PLUGIN_MESSAGE_BYTES) throw new Error("Plugin request is too large.");
    signal?.throwIfAborted();
    // Several lessons may be written at once: a call waits its turn rather than go without.
    const extended = operation.method === "ask" && operation.extended === true;
    if (extended && this.#analyzing) throw new Error("An analysis is already running.");
    if (extended) this.#analyzing = true;
    try {
      await this.#turn(urgent, signal);
    } catch (error) {
      if (extended) this.#analyzing = false;
      throw error;
    }
    try {
      signal?.throwIfAborted();
      await plugin.verify?.();
      if (this.#plugins.get(pluginId) !== plugin) throw new Error("Plugin changed before it could run.");
      signal?.throwIfAborted();
      const reply = await workerReply(plugin.worker, id, input, extended ? ANALYSIS_TIMEOUT : operation.method === "ask" ? ASK_TIMEOUT : WORKER_TIMEOUT, signal);
      this.#failed.delete(pluginId);
      return reply;
    } catch (error) {
      if (!signal?.aborted) this.#failed.set(pluginId, { times: (this.#failed.get(pluginId)?.times ?? 0) + 1, at: Date.now() });
      throw error;
    } finally {
      if (extended) this.#analyzing = false;
      const next = this.#waiting.shift();
      if (next) next.start();
      else this.#running--;
    }
  }
}

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
export type PluginOperation = WithoutId<PluginRequest>;

function allows(manifest: PluginManifest, operation: PluginOperation): boolean {
  switch (operation.method) {
    case "facts": return manifest.facts === true;
    case "check": return manifest.checks === true;
    case "read":
    case "still": return manifest.kinds?.some((kind) => kind.name === operation.kind) ?? false;
    case "ask": return manifest.kinds?.some((kind) => kind.name === operation.kind && kind.asks) ?? false;
    case "exercises": return manifest.exercises?.kind === operation.kind && manifest.exercises.task === operation.task;
    case "grade": return manifest.kinds?.some((kind) => kind.name === operation.kind && kind.tasks.includes(operation.task)) ?? false;
    case "tool": {
      const fields = manifest.tools?.find((item) => item.name === operation.name)?.arguments;
      if (!fields || Object.keys(fields).length !== Object.keys(operation.args).length) return false;
      return Object.entries(fields).every(([key, type]) => Object.hasOwn(operation.args, key) &&
        typeof operation.args[key] === type && validData(operation.args[key]));
    }
  }
}

export function validData(value: unknown, depth = 0): value is Data {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (!value || typeof value !== "object" || depth >= 20) return false;
  if (Array.isArray(value)) return value.every((entry) => validData(entry, depth + 1));
  return Object.entries(value).every(([key, entry]) => key !== "prototype" && !Object.hasOwn(Object.prototype, key) && validData(entry, depth + 1));
}

function workerReply(worker: string, id: number, input: string, time: number, signal?: AbortSignal): Promise<Data> {
  return new Promise((resolve, reject) => {
    let command;
    try {
      command = workerCommand(worker);
    } catch {
      return reject(new Error("Plugin could not start.")); // its folder is gone
    }
    const subprocess = spawn(command.program, command.args, {
      cwd: command.folder,
      env: "Bun" in globalThis ? { BUN_BE_BUN: "1" } : {},
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    let settled = false;
    const chunks: Buffer[] = [];
    let bytes = 0;
    const done = (value: Data, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      subprocess.kill("SIGKILL");
      if (error) reject(new Error(error));
      else resolve(value);
    };
    const abort = () => done(null, "Plugin request was canceled.");
    const timer = setTimeout(() => done(null, "Plugin timed out."), time);
    signal?.addEventListener("abort", abort, { once: true });
    subprocess.on("error", () => done(null, "Plugin could not start."));
    subprocess.stdin.on("error", () => done(null, "Plugin closed its input."));
    subprocess.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > PLUGIN_MESSAGE_BYTES) return done(null, "Plugin reply is too large.");
      chunks.push(chunk);
      if (!chunk.includes(10)) return;
      try {
        const reply = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; result?: Data; error?: unknown };
        if (reply.id !== id || Object.keys(reply).length !== 2 || !Object.hasOwn(reply, "result") || !validData(reply.result)) return done(null, "Plugin did not return a result.");
        done(reply.result);
      } catch {
        done(null, "Plugin did not return valid JSON.");
      }
    });
    subprocess.on("close", () => done(null, "Plugin stopped without replying."));
    if (signal?.aborted) abort();
    else subprocess.stdin.end(input);
  });
}

/** Those of `names` that a text holds, as whole words. */
export function namedIn(names: readonly string[], text: string): string[] {
  const normal = (words: string) => " " + words.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
  const said = normal(text);
  return names.filter((name) => said.includes(normal(name)));
}

export function matches(manifest: Pick<PluginManifest, "subjects">, subject: string): boolean {
  return namedIn(manifest.subjects, subject).length > 0;
}

export function pluginsForGoal(store: Store, host: PluginHost, goalId: string) {
  const goal = store.getGoal(goalId);
  const settings = new Map(store.db.all<{ plugin_id: string; enabled: number }>(
    "SELECT plugin_id, enabled FROM goal_plugins WHERE goal_id = ?", goal.id,
  ).map((row) => [row.plugin_id, row.enabled !== 0]));
  const off = new Set(store.db.all<{ plugin_id: string }>("SELECT plugin_id FROM plugins_off").map((row) => row.plugin_id));
  return host.list().map((manifest) => ({
    manifest,
    // Off for everything comes first; a goal's own choice is kept for when it is on again.
    enabled: !off.has(manifest.id) && (settings.get(manifest.id) ?? matches(manifest, goal.statement)),
  }));
}

export function setGoalPlugin(store: Store, goalId: string, id: string, enabled: boolean): void {
  const goal = store.getGoal(goalId);
  store.db.run(
    "INSERT INTO goal_plugins (goal_id, plugin_id, enabled) VALUES (?, ?, ?) ON CONFLICT(goal_id, plugin_id) DO UPDATE SET enabled = excluded.enabled",
    goal.id, id, enabled ? 1 : 0,
  );
}
