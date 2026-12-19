import { randomUUID } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import JSON5 from "json5";
import { z } from "zod";
import { MAX_PROVIDER_ID, parseModelRef, PROVIDER_ID } from "./models/refs.ts";
import { isKeepAlive } from "./models/providers.ts";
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
      /** Prepare the next session before a study time (spends tokens without the learner asking). */
      prepareAhead: z.boolean().prefault(true),
    })
    .prefault({}),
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

/** Write a JSON file readable only by the current user. */
export async function writePrivateJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}
