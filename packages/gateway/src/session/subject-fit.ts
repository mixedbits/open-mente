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
  /** Probability and statistics in math: its checks may use sympy.stats (PS1; science checks don't see it, general ones aren't run). */
  statistics: boolean;
  /** Geometry figures: shapes, solids, constructions (GM1). */
  geometry: boolean;
  /** Ten-frames, number lines, fraction bars and the like. */
  counting: boolean;
  /** Works of art to show. */
  artworks: boolean;
  /**
   * The subject groups whose lessons draw figures (FE4): where a picture of the thing teaches (molecules, cells,
   * circuits, a system's parts). Empty: no figure rule is sent.
   */
  figureSubjects: FigureSubject[];
}

/** A subject group whose lessons draw figures; each may get drawing guidance of its own (`subjectFigureGuidance`). */
export type FigureSubject = "chemistry" | "biochemistry" | "biology" | "physics" | "earth-science" | "system-design" | "science";

const QUANTITATIVE = /\b(?:math\w*|algebra|calculus|geometry|statistic\w*|probabilit\w*|engineering|financ\w*|accounting|econom\w*|physics|chemistry|quantitative|numerical|calculat\w*|graphs?|curves?|equations?|formulas?)\b/i;
const VECTORS =
  /\b(?:vectors?|matri(?:x|ces)|linear (?:algebra|maps?|transformations?|combinations?|independence|systems?)|eigen\w*|determinants?|span|basis|bases|subspaces?|orthogonal\w*|projections?|(?:dot|cross|inner) products?|gradients?|jacobians?|hessians?|divergence|curl|multivariable|forces?|free-body|newton\w*|velocit\w*|accelerat\w*|displacements?|momentum|torques?|projectiles?|electric|magnetic|fields?|planes?|three-dimensional|3d|complex numbers?|components?|kinematics|two dimensions|2d|equilibrium|circular motion|markov|transition matri\w*|row (?:reduction|echelon)|gaussian elimination|transformations?|coordinate plane|ordered pairs?|plot\w*|points?)\b/i;
const STATISTICS =
  /\b(?:statistic\w*|probabilit\w*|distributions?|random variables?|expected values?|variances?|standard deviations?|z-scores?|t-tests?|t-distributions?|chi-squared?|p-values?|hypothesis test\w*|confidence intervals?|binomial|poisson|bernoulli|normal curves?|bell curves?)\b/i;
/** What a math check may use for probability and statistics (PS1): only what runs fast. E is Euler's number, so expectation is Expect. */
export const STATS_CHECK_RULE =
  "A \"check\" may use SymPy's statistics by these names: Normal('X', mean, sd), Binomial('X', n, p), Bernoulli('X', p), Poisson('X', rate), Geometric('X', p), Uniform('X', a, b), DiscreteUniform('X', [values]), Die('X', 6), Exponential('X', rate), StudentT('X', df), ChiSquared('X', df); Prob(event), Expect(X), variance(X), std(X), cdf(X), quantile(X), given(X, condition). Probability is Prob and expectation Expect (E is Euler's number). An event is written with <, >, <=, >= or Eq(X, k): Prob(Normal('X', 100, 15) < 130), Expect(Binomial('B', 20, Rational(3, 10))), variance(Binomial('B', 20, Rational(3, 10))). A discrete variable's events use Prob, never cdf: Prob(Binomial('B', 10, Rational(1, 2)) <= 3), Prob(Eq(Poisson('K', 3), 2)). A t or chi-square tail uses the cdf, not Prob: a two-sided t-test p-value is 2*(1 - cdf(StudentT('T', 14))(2.145)), a chi-square tail 1 - cdf(ChiSquared('C', 3))(7.815). quantile only for Normal: quantile(Normal('Z', 0, 1))(0.975); a t or chi-square critical value is given as a number in the problem, not computed. No Expect or variance of a StudentT.";
const GEOMETRY =
  /\b(?:geometr\w*|shapes?|triangles?|rectangles?|squares?|circles?|polygons?|quadrilaterals?|parallelograms?|trapezo\w*|rhomb\w*|pentagons?|hexagons?|octagons?|angles?|perimeters?|areas?|volumes?|circumferences?|radius|radii|diameters?|arcs?|chords?|tangents?|sectors?|prisms?|cylinders?|cones?|spheres?|hemispheres?|pyramids?|cubes?|cuboids?|solids?|nets?|polyhedr\w*|tetrahedr\w*|pythagor\w*|congruen\w*|similar(?:ity)?|symmetr\w*|reflections?|rotations?|translations?|dilations?|transformations?|parallel|perpendicular|bisect\w*|constructions?|compass|inscribed|circumscribed|incircle|circumcircle|centroid|trigonometr\w*|sines?|cosines?|unit circle|conics?|ellipses?|parabolas?|hyperbol\w*|euclid\w*|non-euclidean|poincar\w*|tessellat\w*|tilings?|loci|locus|coordinate geometry|distance formula|midpoints?)\b/i;
const COUNTING =
  /\b(?:count\w*|add(?:ing|ition)|subtract\w*|tak(?:e|ing) away|multipl\w*|divi(?:de|ding|sion)|fractions?|place value|number lines?|integers?|negative numbers?|whole numbers?|arithmetic|like terms|percent\w*|ratios?|decimals?|factor(?:s|ing)?|quadratics?)\b/i;
const ART = /\b(?:arts?|artists?|artworks?|paint\w*|sculpt\w*|architect\w*|drawing|photograph\w*|museums?|aesthetic\w*|visual|illustrat\w*|renaissance|baroque|impressionis\w*|modernis\w*|gothic|cathedrals?|temples?|pyramids?|monuments?|statues?|mosaics?|frescos?|pottery|ceramics|posters?|portraits?|buildings?|drawings?)\b/i;
/**
 * The words that name each subject group whose lessons draw figures: `clear`, words that say the subject wherever they
 * are; `inScience`, words that say it only in a science concept ("bonds" in investing, "cells" in phones, "reactions"
 * in history, "databases" in any SQL lesson), so they choose a science concept's group and never turn figures on.
 */
const FIGURE_SUBJECTS: readonly { subject: Exclude<FigureSubject, "science">; clear: RegExp; inScience: RegExp }[] = [
  { subject: "biochemistry", clear: /\b(?:biochemi\w*|metabolis\w*|enzymes?|glycolysis|krebs cycle|citric acid cycle|amino acids?|nucleic acids?)\b/i, inScience: /\b(?:proteins?|pathways?|dna|rna)\b/i },
  { subject: "chemistry", clear: /\b(?:chemistry|chemical (?:reactions?|bonds?|equations?)|molecul\w*|atoms?|atomic structure|covalent|periodic table|stoichiometr\w*|organic chemistry)\b/i, inScience: /\b(?:reactions?|bonds?|bonding|compounds?|acids?|ions?|ionic|elements?)\b/i },
  { subject: "biology", clear: /\b(?:biolog\w*|anatom\w*|physiolog\w*|genetics|photosynthesis|mitosis|meiosis|cell (?:biology|membranes?|division|structure))\b/i, inScience: /\b(?:cells?|cellular|organs?|organisms?|ecolog\w*|evolution|hearts?|blood|circulat\w*|lungs?|kidneys?|tissues?|digesti\w*)\b/i },
  { subject: "physics", clear: /\b(?:physics|thermodynamics|optics|electricity|magnetism|electronics|quantum mechanics|classical mechanics)\b/i, inScience: /\b(?:mechanics|circuits?|forces?|motion|waves?|energy)\b/i },
  { subject: "earth-science", clear: /\b(?:earth sciences?|geolog\w*|plate tectonics|volcano\w*|earthquakes?|meteorolog\w*|oceanograph\w*|water cycle|rock cycle|astronom\w*)\b/i, inScience: /\b(?:climate|weather)\b/i },
  { subject: "system-design", clear: /\b(?:system design|systems design|distributed systems?|software architecture|system architecture|computer architecture|computing architecture|computer networks?|operating systems?)\b/i, inScience: /\b(?:engineering|networking|databases?)\b/i },
];

export function subjectFit(goal: Pick<Goal, "statement" | "language" | "audienceGrade">, concept: Pick<ConceptView, "pack" | "title" | "masteryCriteria">): SubjectFit {
  const { pack } = concept;
  const band = bandOf(goal.audienceGrade)?.id ?? null;
  const words = `${goal.statement} ${concept.title} ${concept.masteryCriteria}`;
  const says = (pattern: RegExp) => !/^en\b/i.test(goal.language) || pattern.test(words);
  const quantitative = pack === "math" || pack === "science" || (pack === "general" && says(QUANTITATIVE));
  // Plotting points and graphs start around grade 5; kindergarten to grade 2 has neither.
  const pastK2 = band !== "k2";
  return {
    quantitative,
    vectors: quantitative && pastK2 && says(VECTORS),
    graphs: quantitative && pastK2,
    statistics: pack === "math" && says(STATISTICS),
    geometry: quantitative && says(GEOMETRY),
    // At school up to grade 8 any math may use them; past that, only a concept about such things.
    counting: pack === "math" && ((band !== null && band !== "912") || says(COUNTING)),
    artworks: pack === "visual-art" || ((pack === "history" || pack === "general" || pack === "writing") && says(ART)),
    figureSubjects: figureSubjectsOf(pack, words, `${concept.title} ${concept.masteryCriteria}`),
  };
}

/**
 * The subject groups a concept's lesson draws figures for. A science concept: those its words or its goal's name, by
 * any of their words, else "science". A general or programming concept: those its own title and criteria name by a
 * clear word (a goal names many subjects, and a word like "cells" many things). Unlike the other rules, looked for in
 * English even when the learner's language is another: the figures help is long, and a lesson in another subject
 * would pay for it every time.
 */
function figureSubjectsOf(pack: string, words: string, own: string): FigureSubject[] {
  if (pack === "science") {
    const named = FIGURE_SUBJECTS.filter((g) => g.clear.test(words) || g.inScience.test(words)).map((g) => g.subject);
    return named.length ? named : ["science"];
  }
  if (pack !== "general" && pack !== "programming") return [];
  return FIGURE_SUBJECTS.filter((g) => g.clear.test(own)).map((g) => g.subject);
}

/** Whether a tutor draws geometry figures: its concept is about geometry, or, with no concept, its goal is. */
export function drawsGeometry(goal: Pick<Goal, "statement" | "language" | "audienceGrade">, concept: Pick<ConceptView, "pack" | "title" | "masteryCriteria"> | null): boolean {
  return subjectFit(goal, concept ?? { pack: "general", title: "", masteryCriteria: "" }).geometry;
}
