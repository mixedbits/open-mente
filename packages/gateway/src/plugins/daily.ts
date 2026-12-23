import type { PluginCatalogue } from "./catalogue.ts";
import { CatalogueError } from "./catalogue.ts";
import type { UpdateChoices } from "./choices.ts";
import type { PluginShelf } from "./shelf.ts";

/**
 * Fetches the published list once a day while the app is open, unless the learner turned that off (D178): so a new version
 * of the app is told of, a plugin that fits a goal can be suggested, and a version that was withdrawn stops running.
 */

const DAY = 24 * 60 * 60_000;
/** How often it is seen whether a day has passed: a computer may have slept. */
const LOOKS = 60 * 60_000;
/** After the start, which has enough to do. */
const FIRST = 15_000;

export interface DailyLookOptions {
  catalogue: PluginCatalogue;
  shelf: PluginShelf;
  choices: UpdateChoices;
  /** Whether the app is set up: until then the learner hasn't been told. */
  isSetUp: () => Promise<boolean>;
  now?: () => number;
}

export class DailyLook {
  readonly #options: DailyLookOptions;
  readonly #now: () => number;
  #timers: NodeJS.Timeout[] = [];
  #looking: Promise<boolean> | undefined;

  constructor(options: DailyLookOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  start(): void {
    const look = (): void => void this.look();
    this.#timers = [setTimeout(look, FIRST), setInterval(look, LOOKS)];
    for (const timer of this.#timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
  }

  /** Looks, when it is time. Whether it asked. */
  look(): Promise<boolean> {
    return (this.#looking ??= this.#look().finally(() => (this.#looking = undefined)));
  }

  async #look(): Promise<boolean> {
    const { catalogue, shelf, choices, isSetUp } = this.#options;
    try {
      const { check, lookedAt } = await choices.read();
      if (!catalogue.published || !check || !(await isSetUp())) return false;
      const since = this.#now() - lookedAt;
      // Well below 0, the computer's clock was set back: better asked once more than not for long.
      if (since > -LOOKS && since < DAY) return false;
      // Any answer is enough for a day, a useless one too. Only with none at all, as offline, is it asked again in an hour.
      const wasAnswered = await shelf.refresh().then(() => true, (error: unknown) => {
        console.error(`[updates] ${(error as Error).message}`);
        return !(error instanceof CatalogueError && error.isUnanswered);
      });
      if (wasAnswered) await choices.change({ lookedAt: this.#now() });
      return true;
    } catch (error) {
      console.error(`[updates] ${(error as Error).message}`);
      return false;
    }
  }
}
