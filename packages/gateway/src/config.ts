import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import JSON5 from "json5";
import { z } from "zod";
import { MAX_PROVIDER_ID, parseModelRef, PROVIDER_ID } from "./models/refs.ts";
import { isKeepAlive, THINKING_LEVELS } from "./models/providers.ts";
import { TEMPLATE_PIECES_MAX, TemplatePieceSchema } from "./prompts/template.ts";

/** Root for config, credentials and (later) state. `OPENMENTE_HOME` overrides `~/.openmente`. */
export function openmenteHome(): string {
  return process.env.OPENMENTE_HOME || join(homedir(), ".openmente");
}

export const configPath = (home = openmenteHome()) => join(home, "openmente.json5");
export const credentialsPath = (home = openmenteHome()) => join(home, "credentials.json");

const ModelRefString = z.string().refine((s) => parseModelRef(s) !== null, {
  message: 'expected "provider/model"',
});

export const SecretRefSchema = z.union([
  z.strictObject({ source: z.literal("env"), id: z.string().min(1) }),
  z.strictObject({ source: z.literal("store") }),
]);
export type SecretRef = z.infer<typeof SecretRefSchema>;

export const ROLES = ["planner", "tutor", "grader", "drill"] as const;
export type Role = (typeof ROLES)[number];

/**
 * Strict like OpenClaw's: unknown keys are errors, so typos surface instead of being ignored.
 * `prefault` makes omitted sections parse to their defaults.
 */
export const ConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  models: z
    .strictObject({
      primary: ModelRefString.optional(),
      fallbacks: z.array(ModelRefString).prefault([]),
      roles: z
        .strictObject({
          planner: ModelRefString.optional(),
          tutor: ModelRefString.optional(),
          grader: ModelRefString.optional(),
          drill: ModelRefString.optional(),
        })
        .prefault({}),
      /** How long a model thinks before it answers, for those that let it be set (OpenRouter's). Absent: the model's own way. */
      thinking: z.record(ModelRefString.refine((ref) => ref.startsWith("openrouter/"), "expected a model of OpenRouter"), z.enum(THINKING_LEVELS)).optional(),
      providers: z
        .record(
          z.string().max(MAX_PROVIDER_ID).regex(PROVIDER_ID),
          z.strictObject({
            label: z.string().optional(),
            api: z.string().optional(),
            baseUrl: z.url().optional(),
            keepAlive: z.string().refine(isKeepAlive).optional(),
            /** Ollama: false asks its models not to think before they answer. */
            thinking: z.boolean().optional(),
          }),
        )
        .prefault({}),
    })
    .prefault({}),
  auth: z.record(z.string().max(MAX_PROVIDER_ID).regex(PROVIDER_ID), z.strictObject({ apiKey: SecretRefSchema })).prefault({}),
  usage: z
    .strictObject({
      /** Price overrides in USD per million tokens, keyed by "provider/model". */
      prices: z
        .record(
          ModelRefString,
          z.strictObject({
            input: z.number().min(0).max(10_000),
            output: z.number().min(0).max(10_000),
            cacheRead: z.number().min(0).max(10_000).optional(),
            cacheWrite: z.number().min(0).max(10_000).optional(),
          }),
        )
        .prefault({}),
      /** Monthly spending limit in USD. At the limit, sessions stop being prepared ahead (D21). */
      monthlyBudgetUsd: z.number().min(0).max(100_000).optional(),
      /** Old switch, kept so an existing config still reads: false is off, true is next class. */
      prepareAhead: z.boolean().optional(),
      /** How far ahead lessons are built in the background (BA1): off, the next class, 3 days or a week. */
      prepareWindow: z.enum(["off", "next", "3d", "week"]).optional(),
    })
    .prefault({}),
  /** How the app looks on this computer: light, dark, or following the system (auto). The desktop app's window is set to it. */
  theme: z.enum(["auto", "light", "dark"]).prefault("auto"),
  /** Desktop notifications (P3). */
  reminders: z
    .strictObject({
      /** "Study session in 15 minutes" before each study time. */
      sessions: z.boolean().prefault(true),
      /** Once a day (9:00–21:00 local) when 5 or more flashcards are due. */
      reviews: z.boolean().prefault(true),
    })
    .prefault({}),
  /**
   * Instructions changed in Settings (PX5): by kind, the template every later fresh build of it uses, for every learner,
   * with when it was changed and the app's template then (`base`, and its hash) to tell when an update changed the
   * app's. A kind the app no longer has is left alone; a slot it no longer fills adds nothing.
   */
  prompts: z
    .record(
      z.string().max(64),
      z.strictObject({
        pieces: z.array(TemplatePieceSchema).max(TEMPLATE_PIECES_MAX),
        changedAt: z.string().max(40),
        baseHash: z.string().max(64),
        base: z.array(TemplatePieceSchema).max(TEMPLATE_PIECES_MAX),
      }),
    )
    .prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;

export type PrepareWindow = "off" | "next" | "3d" | "week";
export const PREPARE_WINDOWS = ["off", "next", "3d", "week"] as const;

/** The learner's effective prepare-ahead window; old configs with only `prepareAhead` still mean off or next class. */
export function prepareWindowOf(config: Config): PrepareWindow {
  if (config.usage.prepareWindow) return config.usage.prepareWindow;
  return config.usage.prepareAhead === false ? "off" : "next";
}

export class ConfigError extends Error {
  readonly path: string;
  constructor(message: string, path: string) {
    super(message);
    this.path = path;
  }
}

export async function loadConfig(home = openmenteHome()): Promise<Config> {
  const path = configPath(home);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return ConfigSchema.parse({});
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON5.parse(text);
  } catch (err) {
    throw new ConfigError(`${path} is not valid JSON5: ${(err as Error).message}`, path);
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(`${path} is invalid:\n${z.prettifyError(parsed.error)}`, path);
  }
  return parsed.data;
}

/**
 * Atomic write (temp file + rename). The previous file is kept as `.bak` so a bad write
 * can always be rolled back by hand.
 */
export async function saveConfig(config: Config, home = openmenteHome()): Promise<void> {
  const valid = ConfigSchema.parse(config);
  const path = configPath(home);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await copyFile(path, `${path}.bak`).catch(() => {});
  const body =
    "// OpenMente configuration. Edit in the app (Settings) or by hand; unknown keys are rejected.\n" +
    JSON.stringify(valid, null, 2) +
    "\n";
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, body, { mode: 0o600 });
  await rename(tmp, path);
}

/** The config changes being written, one after another: each reads what the one before it wrote. */
let writing: Promise<unknown> = Promise.resolve();

/**
 * Change the config: loaded, changed by `change` and saved, after any change already under way, so two at once both
 * keep what the other changed. What `change` throws (a refusal) is thrown here, and nothing is saved.
 */
export function updateConfig(change: (config: Config) => Config | Promise<Config>, home = openmenteHome()): Promise<Config> {
  const run = writing.then(async () => {
    const next = await change(await loadConfig(home));
    await saveConfig(next, home);
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** Whether file modes mean anything here: on Windows the user profile's ACL protects the folder instead. */
const HAS_FILE_MODES = process.platform !== "win32";

/**
 * Write a JSON file readable only by the current user, atomically: a temp file created 0600, written and synced,
 * then renamed over the old one. Its folder is created 0700.
 */
export async function writePrivateJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const body = JSON.stringify(value, null, 2) + "\n";
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeSynced(tmp, body);
    // The mode given at creation is masked by the umask: set it outright.
    if (HAS_FILE_MODES) await chmod(tmp, 0o600);
    await rename(tmp, path);
  } catch (err) {
    // Nothing left behind: the old file is as it was.
    await rm(tmp, { force: true });
    throw err;
  }
}

/** A new file created 0600 with `body`, synced to disk. */
async function writeSynced(path: string, body: string): Promise<void> {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(body);
    await file.sync();
  } finally {
    await file.close();
  }
}

/**
 * At start: the home folder 0700 (created so, when missing) and the credentials file 0600, tightened when they are
 * looser, with a one-line note. Nothing on Windows (D154).
 */
export async function tightenPrivateHome(home = openmenteHome()): Promise<void> {
  if (!HAS_FILE_MODES) return;
  await mkdir(home, { recursive: true, mode: 0o700 });
  if (await tighten(home, 0o700)) console.error("[keys] the OpenMente folder was readable by others: now only you can open it (0700)");
  if (await tighten(credentialsPath(home), 0o600)) console.error("[keys] the credentials file was readable by others: now only you can read it (0600)");
}

/** Sets `mode` on a path whose group or others have any access; true when it did. A missing path is left alone. */
async function tighten(path: string, mode: number): Promise<boolean> {
  let current: number;
  try {
    current = (await stat(path)).mode & 0o777;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  if ((current & 0o077) === 0) return false;
  await chmod(path, mode);
  return true;
}
