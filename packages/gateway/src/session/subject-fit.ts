import { bandOf } from "../learner/band.ts";
import type { ConceptView, Goal } from "../state/store.ts";

/**
 * Which rules a writer needs for this concept (LQ5). A rule for something the concept can't use (matrices in a lesson
 * on commas, ten-frames in an adult's calculus) costs tokens every time and is one more thing to misapply, so it isn't sent.
 *
 * Judged by the concept's subject, the grade, and the words of its title, criteria and goal. The words are English: for
 * a learner taught in another language they can't be looked for, so where only they would tell, the rule is sent.
 */
export interface SubjectFit {
  /** Worked with numbers or formulas: problems to solve, answers computed by SymPy. */
  quantitative: boolean;
  vectors: boolean;
  graphs: boolean;
  /** Ten-frames, number lines, fraction bars and the like. */
  counting: boolean;
  /** Works of art to show. */
  artworks: boolean;
}

const QUANTITATIVE = /\b(?:math\w*|algebra|calculus|geometry|statistic\w*|probabilit\w*|engineering|financ\w*|accounting|econometric\w*|physics|chemistry|quantitative|numerical|calculat\w*)\b/i;
const VECTORS =
  /\b(?:vectors?|matri(?:x|ces)|linear (?:algebra|maps?|transformations?|combinations?|independence|systems?)|eigen\w*|determinants?|span|basis|bases|subspaces?|orthogonal\w*|projections?|(?:dot|cross|inner) products?|gradients?|jacobians?|hessians?|divergence|curl|multivariable|forces?|free-body|newton\w*|velocit\w*|accelerat\w*|displacements?|momentum|torques?|projectiles?|electric|magnetic|fields?|planes?|three-dimensional|3d|complex numbers?)\b/i;
const COUNTING =
  /\b(?:count\w*|add(?:ing|ition)|subtract\w*|tak(?:e|ing) away|multipl\w*|divi(?:de|ding|sion)|fractions?|place value|number lines?|integers?|negative numbers?|whole numbers?|arithmetic|like terms|percent\w*|ratios?|decimals?|factor(?:s|ing)?|quadratics?)\b/i;
const ART = /\b(?:arts?|artists?|artworks?|paint\w*|sculpt\w*|architect\w*|drawing|photograph\w*|museums?|aesthetic\w*|visual|illustrat\w*|renaissance|baroque|impressionis\w*|modernis\w*)\b/i;

export function subjectFit(goal: Pick<Goal, "statement" | "language" | "audienceGrade">, concept: Pick<ConceptView, "pack" | "title" | "masteryCriteria">): SubjectFit {
  const { pack } = concept;
  const band = bandOf(goal.audienceGrade)?.id ?? null;
  const words = `${goal.statement} ${concept.title} ${concept.masteryCriteria}`;
  const says = (pattern: RegExp) => !/^en\b/i.test(goal.language) || pattern.test(words);
  const exact = pack === "math" || pack === "science";
  const older = band !== "k2" && band !== "35";
  return {
    quantitative: exact || (pack === "general" && says(QUANTITATIVE)),
    vectors: exact && older && says(VECTORS),
    graphs: exact && older,
    // At school up to grade 8 any math may use them; past that, only a concept about such things.
    counting: pack === "math" && ((band !== null && band !== "912") || says(COUNTING)),
    artworks: pack === "visual-art" || ((pack === "history" || pack === "general" || pack === "writing") && says(ART)),
  };
}
