import type { PhoneFigure, Question } from "./types.ts";

/**
 * The pictures this page was sent, kept by name (FE4): the computer sends each once, and names it only after that, so
 * a large still isn't sent again with every look. Every picture the latest reply names is kept, however many; past
 * those, at most `KEPT_MORE` others and `KEPT_CHARS` characters of SVG in all, the least recently named let go first.
 */
const KEPT_MORE = 100;
const KEPT_CHARS = 30_000_000;

export class KeptStills {
  readonly #kept = new Map<string, PhoneFigure>();
  #chars = 0;

  /** The names of the pictures kept, to tell the computer. */
  names(): string[] {
    return [...this.#kept.keys()];
  }

  /**
   * The questions with each picture named only replaced by the one kept, and each new one kept. The names are read
   * before anything new is kept, and none the reply names is let go.
   */
  fill(questions: Question[]): Question[] {
    const named = new Set(questions.flatMap((q) => (q.figures ?? []).map((f) => f.id)));
    const filled = questions.map((q) => (q.figures ? { ...q, figures: q.figures.flatMap((f) => this.#resolve(f)) } : q));
    for (const q of filled) for (const f of (q.figures ?? []) as PhoneFigure[]) this.#keep(f);
    this.#letGo(named);
    return filled;
  }

  /** A picture as the reply gives it: sent whole, or named only and taken from what is kept (none, if it isn't). */
  #resolve(figure: NonNullable<Question["figures"]>[number]): PhoneFigure[] {
    if (!("kept" in figure)) return [figure];
    const kept = this.#kept.get(figure.id);
    return kept ? [kept] : [];
  }

  /** Keeps a picture as the most recently named. */
  #keep(figure: PhoneFigure): void {
    const was = this.#kept.get(figure.id);
    if (was) {
      this.#chars -= was.svg.length;
      this.#kept.delete(figure.id);
    }
    this.#kept.set(figure.id, figure);
    this.#chars += figure.svg.length;
  }

  /** Lets go of the least recently named past the bounds, never one the latest reply names. */
  #letGo(named: ReadonlySet<string>): void {
    for (const [id, figure] of this.#kept) {
      if (this.#kept.size <= named.size + KEPT_MORE && this.#chars <= KEPT_CHARS) return;
      if (named.has(id)) continue;
      this.#chars -= figure.svg.length;
      this.#kept.delete(id);
    }
  }
}
