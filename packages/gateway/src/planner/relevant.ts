import { FIELDS, type Field } from "../standing/ladders.ts";

/**
 * What the planner needs to know about the learner's other work, for this goal (PO1). The planner used to be
 * sent every concept of every other goal (up to 150) and the learner's standing in every field, whatever the
 * goal: for a biochemistry course, olympiad combinatorics and transformers. Each is a prompt's worth of tokens
 * and one more thing to misread, so this keeps what touches the goal's subject. Code only: no model is asked.
 */

/** The words of a field's subject, as the start of a word ("chemi" finds "chemistry", "chemical"). */
const FIELD_WORDS: Record<Exclude<Field, "General">, RegExp> = {
  Mathematics:
    /\b(?:math\w*|algebra\w*|calculus|geometr\w*|trigonometr\w*|statistic\w*|probabilit\w*|combinator\w*|topolog\w*|theorems?|proofs?|equations?|matri(?:x|ces)|vectors?|integrals?|olympiad\w*|arithmetic|number theory)\b/,
  Physics: /\b(?:physics|mechanics|quantum|relativit\w*|thermodynamic\w*|electromagnet\w*|optics|kinematics|astrophysic\w*|cosmolog\w*|particle physics)\b/,
  Chemistry:
    /\b(?:chemi\w*|biochemi\w*|molecul\w*|atoms?|atomic|chemical bonds?|bonding|reactions?|stoichiometr\w*|organic chemistry|inorganic|acids?|enzym\w*|cataly\w*|polymers?|periodic table|redox|titrations?|isomers?)\b/,
  Biology:
    /\b(?:biolog\w*|biochemi\w*|cell biology|cellular|genes?|genetic\w*|genom\w*|proteins?|organisms?|anatom\w*|physiolog\w*|ecolog\w*|evolution\w*|metabolism|metabolic|tissues?|neuro\w*|microbio\w*|botany|zoolog\w*|dna|rna|immun\w*|medicine|medical)\b/,
  Programming:
    /\b(?:programming|computer programs?|coding|software|python|javascript|typescript|rust|java|algorithms?|data structures?|computer science|computing|machine learning|deep learning|neural networks?|llms?|pytorch)\b/,
  History: /\b(?:histor\w*|wars?|empires?|revolutions?|civili[sz]ations?|ancient|medieval|dynast\w*|colonial\w*)\b/,
  Art: /\b(?:(?<!martial )arts?|artists?|artworks?|paintings?|painters?|sculpt\w*|impressionis\w*|museums?|renaissance|baroque)\b/,
  Writing: /\b(?:(?:creative|academic|technical|essay) writing|essays?|rhetoric|grammar|poetry|fiction|prose)\b/,
  Languages: /\b(?:spanish|french|german|italian|portuguese|japanese|chinese|mandarin|korean|arabic|russian|vocabulary|conjugat\w*|fluen\w*)\b/,
  Music: /\b(?:music\w*|piano|guitar|violin|harmony|melod\w*|rhythm\w*)\b/,
  Economics: /\b(?:econom\w*|financ\w*|accounting|invest\w*|monetary|fiscal)\b/,
};

/** Words that say nothing about a subject: two titles sharing them aren't about the same thing. */
const GENERIC = new Set(
  "about after again also basic basics before beyond brief case cases core first from full further good great guide have into introduction intro just learn learning level make method methods more most need part practice problem problems project review start study their them theory these this those through tools using what when with without work working your".split(" "),
);

function normalised(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The words of a text that could tell its subject: four letters or more, not generic. */
export function tellingWords(text: string): Set<string> {
  const words = normalised(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((w) => w.length >= 4 && !GENERIC.has(w)));
}

/** The fields a text is about, by the words of each field's subject. */
export function fieldsIn(text: string): Field[] {
  const words = normalised(text);
  return FIELDS.filter((f) => f !== "General" && FIELD_WORDS[f].test(words));
}

/** How many telling words two sets share. */
function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}

/** A concept of another goal, with the field it was sorted into (null until its roadmap's concepts are sorted). */
export interface Candidate {
  title: string;
  field: string | null;
}

/** At most this many concepts of other goals are sent. */
export const MAX_OTHERS = 40;

/**
 * The concepts of other goals worth offering for this goal: those in one of its fields (the field they were
 * sorted into, or by their title's words when they aren't sorted yet), and those whose title shares two telling
 * words with the goal; for a goal in no field, all of them. When there are more than `MAX_OTHERS`, the closest are kept. They stay in their order,
 * so each goal's concepts stay together.
 */
export function relevantCandidates<C extends Candidate>(goalText: string, fields: readonly string[], candidates: readonly C[]): C[] {
  const words = tellingWords(goalText);
  const inField = new Set(fields);
  const kept = [];
  for (const [i, c] of candidates.entries()) {
    const field = c.field ? [c.field] : fieldsIn(c.title);
    const overlap = shared(words, tellingWords(c.title));
    // A goal the field lists can't place (another language, a subject they don't name) is offered them all, as before.
    if (!fields.length || field.some((f) => inField.has(f)) || overlap >= 2) kept.push({ c, i, overlap });
  }
  const closest = kept.sort((a, b) => b.overlap - a.overlap || a.i - b.i).slice(0, MAX_OTHERS);
  return closest.sort((a, b) => a.i - b.i).map((s) => s.c);
}
