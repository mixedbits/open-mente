import type { PluginCatalogue } from "./catalogue.ts";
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

export class DailyLook {
  readonly #catalogue: PluginCatalogue;
  readonly #shelf: PluginShelf;
  readonly #wanted: () => Promise<boolean>;
  readonly #now: () => number;
  #timers: NodeJS.Timeout[] = [];

  constructor({ catalogue, shelf, wanted, now = Date.now }: { catalogue: PluginCatalogue; shelf: PluginShelf; wanted: () => Promise<boolean>; now?: () => number }) {
    this.#catalogue = catalogue;
    this.#shelf = shelf;
    this.#wanted = wanted;
    this.#now = now;
  }

  start(): void {
    const look = (): void => void this.look();
    this.#timers = [setTimeout(look, FIRST), setInterval(look, LOOKS)];
    for (const timer of this.#timers) timer.unref();
  }

  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
  }

  /** Whether it asked. Offline, or with the list out of reach, it says nothing: it looks again in an hour. */
  async look(): Promise<boolean> {
    try {
      if (!this.#catalogue.published || !(await this.#wanted())) return false;
      const since = this.#now() - (await this.#catalogue.fetchedAt());
      // Well below 0, the computer's clock was set back: better asked once more than not for long.
      if (since > -LOOKS && since < DAY) return false;
      await this.#shelf.refresh();
      return true;
    } catch (error) {
      console.error(`[updates] ${(error as Error).message}`);
      return false;
    }
  }
}
