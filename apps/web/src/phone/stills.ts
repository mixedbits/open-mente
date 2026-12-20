import type { PhoneFigure, Question } from "./types.ts";

/**
 * The pictures this page was sent, kept by name (FE4): the computer sends each once, and names it only after that, so
 * a large still isn't sent again with every look. The most kept: a lesson has a few dozen questions at most.
 */
const KEPT_MAX = 100;

export class KeptStills {
  readonly #kept = new Map<string, PhoneFigure>();

  /** The names of the pictures kept, to tell the computer. */
  names(): string[] {
    return [...this.#kept.keys()];
  }

  /** The questions with each picture named only replaced by the one kept, and each new one kept. */
  fill(questions: Question[]): Question[] {
    return questions.map((q) => (q.figures ? { ...q, figures: this.#fillFigures(q.figures) } : q));
  }

  #fillFigures(figures: NonNullable<Question["figures"]>): PhoneFigure[] {
    const out: PhoneFigure[] = [];
    for (const figure of figures) {
      if ("kept" in figure) {
        const kept = this.#kept.get(figure.id);
        if (kept) out.push(kept);
        continue;
      }
      this.#keep(figure);
      out.push(figure);
    }
    return out;
  }

  #keep(figure: PhoneFigure): void {
    this.#kept.delete(figure.id);
    this.#kept.set(figure.id, figure);
    if (this.#kept.size > KEPT_MAX) this.#kept.delete(this.#kept.keys().next().value!);
  }
}
