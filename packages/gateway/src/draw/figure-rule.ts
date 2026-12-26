import { FIGURES_BRIEF, FIGURES_HELP, helpForKinds, RECIPE_SUBJECTS, recipeFor } from "figurefactory";
import type { FigureSubject } from "../session/subject-fit.ts";
import { asksToDraw } from "./sketch.ts";

/**
 * What the tutors are told about drawing (FE4, D161, D147's split): the tutors that reply in text carry a short rule
 * and the figures brief in their instructions, every turn, so they can draw unasked; the whole figures help comes
 * after the learner's words only in a turn that asks for a picture, so the instructions stay the same from one turn
 * to the next and a provider's cache of them still holds. They are no longer told the sketch language (FE9 removes its
 * writing side); `sketch` blocks already written still draw.
 */

/**
 * The rule in a text tutor's instructions. The dedicated paths come first where they fit (D161, until FE6), and a
 * figure keeps the rules the words keep. The brief's last line points to the full instructions, which a turn that
 * asks for a picture carries.
 */
export const FIGURE_RULE = `${FIGURES_BRIEF}
Decide for each reply whether it needs a picture. Most need none: answer in words when words answer it, and when a picture would still help, offer one in a short last sentence (not in every reply). Draw one straight away when they ask or say yes to your offer, or when the answer can't be followed without seeing it: a fenced block whose language is "figure", on lines of its own, holding one FigureScript drawing. One figure a reply unless asked for more. Vectors, graph and geometry blocks are for math only, an artwork line for art only; draw anything physical (a molecule, an organ, apparatus) as a figure. A figure keeps every rule your words keep: it never works out, shows or hints at the answer to a problem the learner is solving or to a check question.`;

/** What the rule adds to every call's input, at the app's four characters a token. */
export const FIGURE_RULE_TOKENS = Math.ceil(FIGURE_RULE.length / 4);

/**
 * At most this many figures in a lesson (FE4): a figure is long to write, and the writer is asked for one where it
 * shows what a section explains, not for a picture book. The high end of a lesson's estimate counts this many.
 */
export const LESSON_FIGURES_MOST = 2;

/** At most this many looks at each of a lesson's figures: one, to keep a build's cost down (a tutor's figure gets two). */
export const LESSON_LOOKS_PER_FIGURE = 1;

/** The most looks a lesson's figures take: what its estimate counts. */
export const LESSON_FIGURE_LOOKS = LESSON_FIGURES_MOST * LESSON_LOOKS_PER_FIGURE;

/**
 * The rule in the lesson writer's instructions, for a subject where a figure teaches (lesson-prompt.ts's picture
 * rules). A figure is a section's field, an array of lines in the lesson's JSON, not a block inside its text: there every quote
 * of the spec would need escaping, and one slip would make the whole lesson unreadable. Code puts it in the section. A lesson there is asked for a figure, so, unlike a tutor's turn, its instructions carry the whole figures
 * help after the brief: written without it, most specs would guess at their fields and be flagged.
 */
const LESSON_FIGURE_MARK = "- Figures the app draws.";
const lessonFigureText = (help: string) => `${LESSON_FIGURE_MARK} A concept in this subject has at least one figure, in the section where it shows what that section explains (a molecule, a reaction, a pathway, a cell, an organ, a mechanism, a circuit, a system and its parts): that section's "figure" is an array of FigureScript lines in the lesson JSON, for example ["flow","node a Water","node b Steam","edge a b"]. Omit Markdown fences; "figure" is null in the other sections. The app shows it at the top of its section, above the text, so write the section around it ("in the figure above, ..."), with its labels in the learner's language. One figure a section, ${LESSON_FIGURES_MOST} in the lesson at most. A vectors, graph or geometry block is only for a math object (a vector sum, a function's graph, a shape with its measures), an artwork only for a work of art: anything physical (a molecule, an organ, apparatus, a mechanism, a system) is a figure, even when it has directions or angles. A figure never works out, shows or hints at the answer to a check question.
${FIGURES_BRIEF}

${help}
In lesson JSON, put each drawing in the section’s "figure" array, one string per line without fences.`;

/**
 * The kinds each subject group draws, by its recipe: the help carries their instructions and the names of the rest
 * (a chemistry lesson needn't read how a sequence diagram is written). Null for general science: every kind.
 */
const KINDS_OF: Readonly<Record<FigureSubject, readonly string[] | null>> = {
  chemistry: ["flow", "bar", "illustration", "molecule", "steps"],
  biochemistry: ["flow", "bar", "illustration", "molecule", "steps"],
  biology: ["flow", "bar", "illustration", "steps"],
  physics: ["flow", "bar", "illustration", "solid", "steps", "motion"],
  "earth-science": ["flow", "bar", "illustration", "solid", "steps"],
  "system-design": ["flow", "sequence", "bar", "steps"],
  science: null,
};

/**
 * The figures help for a lesson in these subject groups: whole with none, or when one of them may draw anything. (A
 * tutor's turn always has it whole: a learner who asks for a picture may ask for any kind.)
 */
function helpForSubjects(subjects: readonly FigureSubject[]): string {
  const kinds = subjects.map((subject) => KINDS_OF[subject]);
  if (!kinds.length || kinds.includes(null)) return FIGURES_HELP;
  return helpForKinds(["figurescript", ...kinds.flatMap((each) => each ?? [])]);
}

/** FigureFactory's recipe for each subject group; the general "science" group has none. */
const RECIPE_OF: Readonly<Record<FigureSubject, string | null>> = {
  chemistry: "chemistry",
  biochemistry: "biochemistry",
  biology: "biology",
  physics: "physics",
  "earth-science": "earth-science",
  "system-design": "computing",
  science: null,
};

/**
 * What the app asks of a molecule, after the recipes of chemistry and biochemistry: they say what can be drawn, and a
 * writer told only that drew a hydrogen bond flat, and a section on finding groups with none marked. A mark is only as
 * good as its atom's number, so how to count is said too; whoever looks at the drawing is told the same.
 */
export const MOLECULE_RULE = `Molecules in OpenMente:
- About a molecule's shape, a bond angle, or one hydrogen bond between two molecules: \`view 3d\`. There the bond joins the two O or N atoms, with no \`[H]\` written: rows \`smiles "O.O"\`, \`view 3d\`, \`interactions [{"from":0,"to":1,"label":"hydrogen bond"}]\`.
- Several hydrogen bonds (a base pair, water's network) or one inside a molecule: no \`view\` row, as 3D draws these wrong. Write each shared H as \`[H]\` and join it to the O or N: \`smiles "[H]O[H].O.O"\`, \`interactions [{"from":0,"to":3,"label":"hydrogen bond"},{"from":2,"to":4}]\`.
- A reaction is always drawn flat, and 3D doesn't show handedness (L or D, R or S): never say that it does.
- When the words beside it name groups or atoms of the structure (functional groups, the α or anomeric carbon, what a reaction changes): mark each one on its main atom, a color for each kind, at most 24, as in \`smiles "NC(CS)C(=O)O"\` with the rows \`atom 0 Amino color=blue\`, \`atom 3 Thiol color=orange\`, \`atom 4 Carboxyl color=green\`. A section that teaches how to find them marks them too; leave them unmarked only when a question the learner answers asks to find them. When you check a drawing with no marks, add none unless its request names them.
- Number the atoms from 0 in the order the SMILES writes them, on through every molecule and both sides of \`>>\`. Only atoms count: a bracket such as \`[C@@H]\` is one, and ring digits, bonds and parentheses are none. Count again before you finish: a mark on the wrong atom teaches something false.`;
const DRAWS_MOLECULES: ReadonlySet<FigureSubject> = new Set<FigureSubject>(["chemistry", "biochemistry"]);

/** At most this many subject recipes go with one figure rule: a concept rarely spans more, and each is long. */
const RECIPES_MOST = 2;

/**
 * How each subject group draws (chemistry's structures, biology's cut-aways, a system's boxes and arrows): the
 * recipes of FigureFactory for the concept's groups, and the app's rule for molecules, sent only with a figure rule or a turn that asks for a picture.
 */
export function subjectFigureGuidance(subjects: readonly FigureSubject[]): string {
  const recipes: string[] = [];
  for (const subject of subjects) {
    const name = RECIPE_OF[subject];
    const recipe = name ? recipeFor(name) : undefined;
    if (recipe && !recipes.includes(recipe)) recipes.push(recipe);
  }
  const molecules = subjects.some((subject) => DRAWS_MOLECULES.has(subject)) ? [MOLECULE_RULE] : [];
  return [...recipes.slice(0, RECIPES_MOST), ...molecules].join("\n\n");
}

/** The most the subject guidance adds, at the app's four characters a token: the two longest recipes and the rule for molecules. */
export const SUBJECT_GUIDANCE_TOKENS = (() => {
  const lengths = RECIPE_SUBJECTS.map((name) => recipeFor(name)?.length ?? 0).sort((a, b) => b - a);
  // The line that introduces the guidance in a turn or a look ("How figures are drawn in this subject:").
  const heading = 60;
  const separators = RECIPES_MOST * 2 + heading;
  const longest = lengths.slice(0, RECIPES_MOST).reduce((sum, n) => sum + n, separators + MOLECULE_RULE.length);
  return Math.ceil(longest / 4);
})();

/** The rule for a lesson whose subject groups draw figures; null when none does (no figure text is sent). */
export function lessonFigureRule(subjects: readonly FigureSubject[]): string | null {
  if (!subjects.length) return null;
  const guidance = subjectFigureGuidance(subjects);
  const rule = lessonFigureText(helpForSubjects(subjects));
  if (!guidance) return rule;
  return `${rule}\n\n${guidance}`;
}

/** Whether a lesson writer's instructions ask for figures: a chosen or edited prompt (PX3) may not. */
export function asksForLessonFigures(system: string): boolean {
  return system.includes(LESSON_FIGURE_MARK);
}

/** What the lesson rule adds to a lesson's input at most, at the app's four characters a token, its subject guidance too. */
export const LESSON_FIGURE_RULE_TOKENS = Math.ceil(lessonFigureText(FIGURES_HELP).length / 4) + SUBJECT_GUIDANCE_TOKENS;

/** What a turn that asks for a picture carries after the learner's words. */
function figureNote(placement: string): string {
  const where = placement ? `\n${placement}` : "";
  return `\n\n(If a picture would help answer this, you can draw one: a fenced block whose language is "figure", on lines of its own, holding one FigureScript drawing.\n${FIGURES_HELP}\nUse the fence label "figure" in your reply, even when examples use "figurescript".${where})`;
}

/**
 * The figures help for a turn, to add after the learner's words: empty unless they ask for a picture. `placement`:
 * where a tutor that replies in JSON puts the block.
 */
export function figureHelpFor(asked: string, placement = "", subjects: readonly FigureSubject[] = []): string {
  if (!asksToDraw(asked)) return "";
  const guidance = subjectFigureGuidance(subjects);
  if (!guidance) return figureNote(placement);
  return `${figureNote(placement)}\n\n(How figures are drawn in this subject:\n${guidance})`;
}

/**
 * Where a tutor that replies in JSON (the goal's, the research tutor) puts a figure: after the JSON's block, not in a
 * JSON field. In a string every quote of the spec would need escaping; as an object, a spec with a slip would make the
 * whole reply's JSON unreadable, its changes or goals with it. After the JSON, a spec that doesn't parse costs only
 * itself, and the one retry splices one block.
 */
export const FIGURE_AFTER_JSON = "Here the figure isn't put in the JSON: write the JSON's block first, then the figure block, on lines of its own after it.";

/**
 * The help's tokens, at four characters a token (with the longest placement and some room): what a turn that asks
 * for a picture adds to its input, counted at the high end of a tutor's estimate.
 */
export const FIGURE_HELP_TOKENS = Math.ceil((figureNote("").length + 300) / 4);

/**
 * What a figure may add to a reply's output, at the high end. The engine's live runs wrote about 1,100 to 1,800
 * output tokens a figure, and its longest spec was under 9,000 characters (a four-stroke engine in four steps), about
 * 2,250 tokens; rounded up.
 */
export const FIGURE_OUTPUT_TOKENS = 2400;

/**
 * What thinking at high effort may add to a call that draws (D166): a turn that asks for a picture, and a look at a
 * figure. At low effort the live runs wrote 1,100 to 1,800 output tokens a figure, thinking with it; high effort is
 * assumed to think up to about twice as long before a figure, so 3,000 more tokens, at the high end. The call's output
 * limit is raised by as much, so thinking can't cut the reply short.
 */
export const DRAW_THINKING_TOKENS = 3000;

/**
 * How a tutor's turn is asked: at high effort, with room for its thinking, when the learner asks for a picture (D166);
 * as before otherwise. `maxTokens`: the turn's usual output limit.
 */
export function drawingTurn(asked: string, maxTokens: number): { maxTokens: number; effort?: "high" } {
  if (!asksToDraw(asked)) return { maxTokens };
  return { maxTokens: maxTokens + DRAW_THINKING_TOKENS, effort: "high" };
}
