import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * What the learner answered about new versions and suggested plugins, and when the list was last looked for: in a file of its
 * own beside the settings, since an older app refuses settings it doesn't know. (Not in the browser, whose storage belongs to
 * an address, and the desktop app has another at each start.)
 */

const FILE = "updates.json";
const MOST_ANSWERS = 500;

const choicesSchema = z.object({
  /** Whether to look once a day (D178). */
  check: z.boolean().catch(true),
  lookedAt: z.number().catch(0),
  /** What was offered and answered with Not now: `version 0.2.0`, `plugin chess <goal>`. */
  notNow: z.array(z.string().max(200)).catch([]),
});
export type Choices = z.infer<typeof choicesSchema>;

export class UpdateChoices {
  readonly #home: string;
  #choices: Choices | undefined;
  #saving: Promise<void> = Promise.resolve();

  constructor(home: string) {
    this.#home = home;
  }

  async read(): Promise<Choices> {
    if (!this.#choices) {
      let kept: unknown = {};
      try {
        kept = JSON.parse(await readFile(join(this.#home, FILE), "utf8"));
      } catch {
        // None yet, or none that can be read.
      }
      this.#choices ??= choicesSchema.safeParse(kept).data ?? choicesSchema.parse({});
    }
    return this.#choices;
  }

  /** Goes by the change from now on, also when it can't be written down: until the app is closed, at least. */
  async change(patch: Partial<Choices>): Promise<Choices> {
    const next = { ...(await this.read()), ...patch };
    this.#choices = next;
    this.#saving = this.#saving.then(async () => {
      const file = join(this.#home, FILE);
      await mkdir(this.#home, { recursive: true });
      await writeFile(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
      await rename(`${file}.new`, file);
    }).catch((error: unknown) => console.error(`[updates] what was chosen couldn't be kept: ${(error as Error).message}`));
    await this.#saving;
    return next;
  }

  async sayNotNow(offer: string): Promise<void> {
    const { notNow } = await this.read();
    await this.change({ notNow: [...notNow.filter((each) => each !== offer), offer].slice(-MOST_ANSWERS) });
  }
}
