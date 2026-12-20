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
/** The words that name each subject group whose lessons draw figures. */
const FIGURE_SUBJECTS: readonly [Exclude<FigureSubject, "science">, RegExp][] = [
  ["biochemistry", /\b(?:biochemi\w*|metabolis\w*|enzymes?|proteins?|pathways?|glycolysis|krebs|citric acid cycle|amino acids?|nucleic acids?|dna|rna)\b/i],
  ["chemistry", /\b(?:chemi\w*|molecul\w*|reactions?|atoms?|atomic|bonds?|bonding|periodic table|compounds?|acids?|stoichiometr\w*|organic chemistry|ions?|ionic)\b/i],
  ["biology", /\b(?:biolog\w*|cells?|cellular|anatom\w*|physiolog\w*|organs?|organisms?|genetics?|ecolog\w*|evolution|photosynthesis|mitosis|meiosis)\b/i],
  ["physics", /\b(?:physics|mechanics|thermodynamics|optics|electricity|magnetism|circuits?|electronics)\b/i],
  ["earth-science", /\b(?:earth sciences?|geolog\w*|plate tectonics|volcano\w*|earthquakes?|meteorolog\w*|climate|weather|oceanograph\w*|water cycle|rock cycle|astronom\w*)\b/i],
  ["system-design", /\b(?:engineering|system design|systems design|distributed systems?|software architecture|system architecture|computer architecture|computing architecture|networking|computer networks?|operating systems?|databases?)\b/i],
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
    figureSubjects: figureSubjectsOf(pack, words),
  };
}

/**
 * The subject groups a concept's lesson draws figures for: those its words name, in a science, general or programming
 * concept; a science concept whose words name none is "science". Unlike the other rules, looked for in English even
 * when the learner's language is another: the figures help is long, and a lesson in another subject would pay for it
 * every time.
 */
function figureSubjectsOf(pack: string, words: string): FigureSubject[] {
  if (pack !== "science" && pack !== "general" && pack !== "programming") return [];
  const named: FigureSubject[] = FIGURE_SUBJECTS.filter(([, pattern]) => pattern.test(words)).map(([subject]) => subject);
  if (pack === "science" && !named.length) return ["science"];
  return named;
}

/** Whether a tutor draws geometry figures: its concept is about geometry, or, with no concept, its goal is. */
export function drawsGeometry(goal: Pick<Goal, "statement" | "language" | "audienceGrade">, concept: Pick<ConceptView, "pack" | "title" | "masteryCriteria"> | null): boolean {
  return subjectFit(goal, concept ?? { pack: "general", title: "", masteryCriteria: "" }).geometry;
}
