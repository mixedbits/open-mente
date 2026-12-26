import { describe, expect, it } from "vitest";
import { FIGURES_BRIEF, FIGURES_HELP } from "figurefactory";
import { mathUserPrompt } from "../packs/math/prompt.ts";
import { lessonSystem } from "./lesson-prompt.ts";
import { drawsGeometry, subjectFit, tutorShows } from "./subject-fit.ts";
import type { ConceptView, Goal, Grade } from "../state/store.ts";

const goal = (statement: string, audienceGrade: Grade | null = null, language = "en") => ({ statement, language, audienceGrade, targetLevel: "proficient", targetNote: null }) as unknown as Goal;
const concept = (pack: string, title: string) => ({ pack, title, masteryCriteria: "Can do it.", openMisconceptions: [] }) as unknown as ConceptView;

const VECTORS = "You can draw vectors";
const GRAPHS = "You can graph functions";
const COUNTING = "ten-frame";
const SYMPY = "SymPy";
const STATS = "Prob(event), Expect(X)";
const ARTWORKS = '"artworks"';
const PROGRAMS = '"code": the complete example program';
const FIGURES = "Figures from the learner's course document";

/** Which rules a lesson's writer is told, of those that only some lessons can use. */
function rulesFor(g: Goal, c: ConceptView, figures = false): string[] {
  const system = lessonSystem(g, c, figures ? { figures: [{ id: "f", code: "F1", caption: "A figure", page: 3 }] } : {});
  return [VECTORS, GRAPHS, COUNTING, SYMPY, STATS, ARTWORKS, PROGRAMS, FIGURES].filter((rule) => system.includes(rule));
}

describe("the lesson writer is told only the rules its concept can use (LQ5)", () => {
  it("gives each subject its own rules, and no other's", () => {
    expect(rulesFor(goal("Learn to add", "1"), concept("math", "Adding within 10"))).toEqual([COUNTING, SYMPY]);
    expect(rulesFor(goal("Become competent at linear algebra"), concept("math", "Eigenvalues and eigenvectors"))).toEqual([VECTORS, GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn calculus"), concept("math", "Limits"))).toEqual([GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn mechanics"), concept("science", "Newton's second law"))).toEqual([VECTORS, GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn the French Revolution"), concept("history", "The Estates-General"))).toEqual([]);
    expect(rulesFor(goal("Pass art history"), concept("visual-art", "Impressionism"))).toEqual([ARTWORKS]);
    expect(rulesFor(goal("Learn Python"), concept("programming", "Loops"))).toEqual([PROGRAMS]);
    // Figures of the course document only when there are some to place.
    expect(rulesFor(goal("Learn the French Revolution"), concept("history", "The Estates-General"), true)).toEqual([FIGURES]);
  });

  it("a history lesson about a painting or a building still gets its artworks", () => {
    expect(rulesFor(goal("Learn the French Revolution"), concept("history", "Painting the Revolution: David"))).toEqual([ARTWORKS]);
    expect(rulesFor(goal("Learn medieval history"), concept("history", "Gothic cathedrals"))).toEqual([ARTWORKS]);
  });

  it("a concept worked with numbers but planned as general still gets graphs, and vectors where it is about them (review of LQ5)", () => {
    expect(rulesFor(goal("Learn physics"), concept("general", "Projectile motion"))).toEqual([VECTORS, GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn economics", "11"), concept("general", "Supply and demand"))).toEqual([GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn AP Physics 1"), concept("science", "Kinematics in two dimensions"))).toEqual([VECTORS, GRAPHS, SYMPY]);
  });

  it("a grade-5 lesson on the coordinate plane can graph and mark points; a grade-1 lesson can't", () => {
    expect(rulesFor(goal("Learn math", "5"), concept("math", "Graphing points on the coordinate plane"))).toEqual([VECTORS, GRAPHS, COUNTING, SYMPY]);
    expect(rulesFor(goal("Learn math", "1"), concept("math", "Adding within 10"))).toEqual([COUNTING, SYMPY]);
  });

  it("a lesson on matrices is told it can check with Matrix(...); one on limits isn't", () => {
    expect(lessonSystem(goal("Become competent at linear algebra"), concept("math", "Eigenvalues"))).toContain("Matrix(...).det()");
    expect(lessonSystem(goal("Learn calculus"), concept("math", "Limits"))).not.toContain("Matrix(");
  });

  it("a math lesson and practice on statistics are told the check's statistics names; science, general and others aren't (PS1)", () => {
    const practice = (g: Goal, c: ConceptView) => mathUserPrompt({ goal: g, concept: c, count: 3, difficulty: 2, types: ["numeric"], avoid: [] });
    expect(rulesFor(goal("Learn AP Statistics"), concept("math", "The normal distribution"))).toEqual([GRAPHS, SYMPY, STATS]);
    expect(practice(goal("Learn AP Statistics"), concept("math", "Binomial probability"))).toContain(STATS);
    // Science checks don't see sympy.stats, and a general concept's checks aren't run.
    expect(rulesFor(goal("Learn statistics"), concept("general", "Hypothesis testing with t-tests"))).toEqual([GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn genetics"), concept("science", "Probability in Mendelian inheritance"))).toEqual([GRAPHS, SYMPY]);
    expect(rulesFor(goal("Aprender biología", null, "es"), concept("science", "Herencia"))).toEqual([VECTORS, GRAPHS, SYMPY]);
    expect(rulesFor(goal("Learn calculus"), concept("math", "Limits"))).toEqual([GRAPHS, SYMPY]);
    expect(practice(goal("Learn calculus"), concept("math", "Limits"))).not.toContain(STATS);
  });

  it("in another language, where the words can't be read, sends what the subject may need", () => {
    expect(rulesFor(goal("Aprender álgebra", null, "es"), concept("math", "Ecuaciones"))).toEqual([VECTORS, GRAPHS, COUNTING, SYMPY, STATS]);
  });

  it("asks for three check questions where the lesson keeps three: two problems and one more, never a fourth", () => {
    const math = lessonSystem(goal("Learn calculus"), concept("math", "Limits"));
    expect(math).toContain("three, two of them problems to solve");
    expect(math).toContain('of kind "explain" or of kind "choice", never both');
    expect(math).not.toContain("at least two of kind");
    const history = lessonSystem(goal("Learn the French Revolution"), concept("history", "The Estates-General"));
    expect(history).toContain('Check questions are of kind "explain"');
    expect(history).not.toContain('"kind": "problem"');
  });

  it("is much shorter for a lesson that needs none of the drawing rules", () => {
    const longest = lessonSystem(goal("Become competent at linear algebra"), concept("math", "Eigenvalues"));
    const history = lessonSystem(goal("Learn the French Revolution"), concept("history", "The Estates-General"));
    expect(history.length).toBeLessThan(longest.length * 0.7);
  });

  it("math practice gets matrices and vectors only for a concept about them, and counting drawings only where they fit", () => {
    const prompt = (g: Goal, c: ConceptView) => mathUserPrompt({ goal: g, concept: c, count: 3, difficulty: 2, types: ["numeric"], avoid: [] });
    const eigen = prompt(goal("Linear algebra"), concept("math", "Eigenvalues"));
    expect(eigen).toContain("Matrix(...).det()");
    expect(eigen).toContain(VECTORS);
    const limits = prompt(goal("Calculus"), concept("math", "Limits"));
    for (const rule of ["Matrix(", VECTORS, COUNTING]) expect(limits).not.toContain(rule);
    expect(prompt(goal("Add", "1"), concept("math", "Adding"))).toContain(COUNTING);
    // Nothing left unfilled.
    for (const p of [eigen, limits]) expect(p).not.toContain("${");
  });

  it("math practice on geometry may give a figure in a problem, never its answer (GM2); practice on limits isn't told of figures", () => {
    const prompt = (g: Goal, c: ConceptView) => mathUserPrompt({ goal: g, concept: c, count: 3, difficulty: 2, types: ["numeric"], avoid: [] });
    const area = prompt(goal("Geometry"), concept("math", "Area of a trapezoid"));
    expect(area).toContain("```geometry");
    expect(area).toContain("never with its answer");
    expect(prompt(goal("Calculus"), concept("math", "Limits"))).not.toContain("geometry");
  });

  it("reads the subject from the concept's words only in English", () => {
    expect(subjectFit(goal("Learn physics"), concept("science", "Energy conservation")).vectors).toBe(false);
    expect(subjectFit(goal("Aprender física", null, "es"), concept("science", "Energía")).vectors).toBe(true);
    // No vectors or graphs for the youngest, in any language.
    expect(subjectFit(goal("Aprender", "2", "es"), concept("math", "Sumar"))).toMatchObject({ vectors: false, graphs: false, counting: true });
    // A Markov chain's answers are matrices.
    expect(subjectFit(goal("Learn probability"), concept("math", "Markov chains")).vectors).toBe(true);
  });

  it("a lesson on area, volume, circles or proofs in geometry is told it can draw figures (GM1); one on fractions isn't", () => {
    const told = (g: Goal, c: ConceptView) => lessonSystem(g, c, {}).includes('language "geometry"');
    expect(told(goal("Get through ESA math"), concept("math", "Area of polygons and volumes of boxes"))).toBe(true);
    expect(told(goal("Geometry for grade 3", "3"), concept("math", "Shapes and their sides"))).toBe(true);
    expect(told(goal("Learn hyperbolic geometry"), concept("math", "The Poincaré disk model"))).toBe(true);
    expect(told(goal("Learn fractions", "4"), concept("math", "Adding fractions"))).toBe(false);
    expect(told(goal("Learn French"), concept("language", "Shapes in French"))).toBe(false);
    // The tutors: for a concept about geometry, or with no concept, a goal about it.
    expect(drawsGeometry(goal("Learn calculus"), concept("math", "Volumes of revolution"))).toBe(true);
    expect(drawsGeometry(goal("Learn calculus"), concept("math", "Limits"))).toBe(false);
    expect(drawsGeometry(goal("Pass the geometry regents"), null)).toBe(true);
    // A tutor is told how to show what fits its concept; without one, as before.
    expect(tutorShows(goal("Get good at chess"), concept("general", "Forks and pins"))).toEqual({ geometry: false, vectors: false, graphs: false, artworks: false });
    expect(tutorShows(goal("Learn the French Revolution"), concept("history", "The Terror")).artworks).toBe(true);
    expect(tutorShows(goal("Learn calculus"), concept("math", "Limits"))).toMatchObject({ graphs: true, artworks: false });
    expect(tutorShows(goal("Get good at chess"), null)).toEqual({ geometry: false, vectors: true, graphs: true, artworks: true });
  });
});

describe("lessons draw figures where a figure teaches (FE4)", () => {
  const groups = (g: Goal, c: ConceptView) => subjectFit(g, c).figureSubjects;

  it("a chemistry or biology concept gets figures, not the vectors or geometry blocks; physics keeps them", () => {
    const fit = (g: Goal, c: ConceptView) => subjectFit(g, c);
    const polarity = fit(goal("Learn chemistry"), concept("science", "Polarity: bond dipoles, bond angles and intermolecular forces"));
    expect(polarity.vectors).toBe(false);
    expect(polarity.geometry).toBe(false);
    expect(polarity.figureSubjects).toEqual(["chemistry"]);
    const enzymes = fit(goal("Learn biochemistry"), concept("science", "Activation energy and enzymes"));
    expect(enzymes.figureSubjects).toEqual(["biochemistry"]);
    expect(enzymes.vectors).toBe(false);
    expect(enzymes.graphs).toBe(true);
    const forces = fit(goal("Learn mechanics"), concept("science", "Forces on an inclined plane"));
    expect(forces.figureSubjects).toEqual(["physics"]);
    expect(forces.vectors).toBe(true);
    // A physics concept whose title names no subject, under any goal, keeps its vectors.
    expect(fit(goal("Learn science"), concept("science", "Momentum and collisions")).vectors).toBe(true);
    expect(fit(goal("Learn chemistry"), concept("science", "Electric fields")).vectors).toBe(true);
    expect(fit(goal("Learn science"), concept("science", "Velocity and acceleration")).figureSubjects).toEqual(["physics"]);
    // A general concept on a joint isn't physics.
    expect(fit(goal("Learn about the body"), concept("general", "Mechanics of the knee")).figureSubjects).toEqual([]);
  });

  it("a science concept about an organ or the blood is biology, so it gets biology's drawing guidance", () => {
    expect(groups(goal("Understand the human body"), concept("science", "How the heart pumps blood"))).toContain("biology");
    expect(groups(goal("Learn some science"), concept("science", "The lungs and breathing"))).toContain("biology");
    expect(groups(goal("Learn earth science"), concept("science", "Ocean circulation"))).not.toContain("biology");
  });
  const DRAWN = 'that section\'s "figure" is an array of FigureScript lines';

  it("is on for the sciences and system design, by subject group", () => {
    expect(groups(goal("Learn biochemistry"), concept("science", "Enzyme kinetics"))).toContain("biochemistry");
    expect(groups(goal("Learn chemistry"), concept("science", "Covalent bonds"))).toContain("chemistry");
    expect(groups(goal("Learn biology"), concept("science", "Cell membranes"))).toEqual(["biology"]);
    expect(groups(goal("Learn physics"), concept("science", "Simple circuits"))).toEqual(["physics"]);
    expect(groups(goal("Prepare for interviews"), concept("general", "System design: caching"))).toEqual(["system-design"]);
    expect(groups(goal("Learn backend work"), concept("programming", "Distributed systems basics"))).toEqual(["system-design"]);
    // A science concept whose words name no group still draws.
    expect(groups(goal("Learn science"), concept("science", "Fair tests"))).toEqual(["science"]);
  });

  it("is off for other subjects", () => {
    expect(groups(goal("Learn the French Revolution"), concept("history", "The Estates-General"))).toEqual([]);
    expect(groups(goal("Read novels"), concept("general", "Narrators in literature"))).toEqual([]);
    expect(groups(goal("Learn to add", "1"), concept("math", "Adding within 10"))).toEqual([]);
    expect(groups(goal("Learn Python"), concept("programming", "For loops"))).toEqual([]);
    // Words that name a science only in a science concept, and a goal's words, don't turn it on for a general one.
    expect(groups(goal("Learn investing"), concept("general", "Government bonds"))).toEqual([]);
    expect(groups(goal("Learn history"), concept("general", "Reactions to the treaty"))).toEqual([]);
    expect(groups(goal("Plan my career"), concept("general", "Career pathways"))).toEqual([]);
    expect(groups(goal("Repair phones"), concept("general", "Battery cells"))).toEqual([]);
    expect(groups(goal("Learn jazz"), concept("general", "The evolution of bebop"))).toEqual([]);
    expect(groups(goal("Learn politics"), concept("general", "Climate policy"))).toEqual([]);
    expect(groups(goal("Learn SQL"), concept("programming", "Joins in relational databases"))).toEqual([]);
    expect(groups(goal("Learn biology and literature"), concept("general", "Narrators in novels"))).toEqual([]);
    // Words in another language can't name a group: a general concept there gets no figure text.
    expect(groups(goal("Aprender historia", null, "es"), concept("general", "La revolución"))).toEqual([]);
  });

  it("puts the figure rule and the figures help in the instructions only when on", () => {
    const biochem = lessonSystem(goal("Learn biochemistry"), concept("science", "Glycolysis"));
    expect(biochem).toContain(DRAWN);
    expect(biochem).toContain('"figure": null');
    expect(biochem).toContain(FIGURES_BRIEF);
    // Of the help, only the kinds the subject draws.
    expect(biochem).toContain("## `molecule`");
    expect(biochem).not.toContain("## `sequence`");
    expect(lessonSystem(goal("Learn science"), concept("science", "The scientific method"))).toContain(FIGURES_HELP);
    expect(biochem).toContain("the figures you draw (below) are the pictures you make");
    for (const [g, c] of [
      [goal("Learn the French Revolution"), concept("history", "The Estates-General")],
      [goal("Read novels"), concept("general", "Narrators in literature")],
      [goal("Learn to add", "1"), concept("math", "Adding within 10")],
    ] as const) {
      const system = lessonSystem(g, c);
      expect(system).not.toContain(DRAWN);
      expect(system).not.toContain('"figure"');
      expect(system).not.toContain(FIGURES_BRIEF.slice(0, 60));
      expect(system).toContain("- You can't show, download or link to images yourself.");
    }
  });
});
