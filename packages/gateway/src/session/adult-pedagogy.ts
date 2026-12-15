import type { AdultLevel } from "../state/store.ts";

/**
 * How a subject is taught past school (D127): given to the lesson writer for a learner whose level is college,
 * graduate school or adult learning, or who has no grade at all (taught as an adult). The counterpart of the K–12
 * parts (math-pedagogy.ts and the others): a core for every subject, a part for the level, and a part for the
 * subject when the concept's pack has one.
 *
 * Drawn from what research on learning says holds for adults and university students: start from why it matters
 * to the learner and from what they already know (adult learning); organise knowledge as experts do, practise the
 * hard parts alone and then together, and give targeted feedback (How Learning Works); active work over reading;
 * worked examples for a newcomer, fading as expertise grows (the expertise-reversal effect); and each discipline's
 * own ways of thinking.
 */
const CORE = `Teaching an adult (a college or graduate student, or an adult learning for work or for themselves). This works within the lesson design, the rules for the parts and what was said above about this learner and this lesson (a refresher stays short; the lesson stays within the time given); where they differ, those hold.
- Start from why it matters to this learner: tie the lesson to their goal and to what they want to be able to do, and say plainly what it will let them do.
- Use what they bring. An adult arrives with experience and with settled ideas, some of them wrong: build on what is right, and name and test what is not instead of talking past it.
- Organise the knowledge as an expert does: the central idea first and how the parts connect, then the details hung on it. Say where this concept sits in the subject and in the learner's roadmap.
- Lead with a problem, a case or a task worth solving; the general idea comes out of it and is then used somewhere new.
- Fit the help to how much they know of this idea: for a newcomer, complete worked examples in small steps; as they gain it, fewer worked steps, more problems to solve and methods to compare. Detailed help a newcomer needs slows down someone who already knows it.
- Make them think, not only read: every section asks them to predict, explain why, compare, or find the mistake, before the answer is given.
- Practise the hard parts on their own, then put them together in the whole task, and show when the idea applies and when it does not.
- Show how an expert checks work and understanding (an estimate, a special case, a limit, units, a second method), and ask the learner how sure they are and why.
- Respect their time and judgment: no padding or encouragement for its own sake, the shortest sound path to the objective, and what is optional said to be optional.
- Be exact: the field's proper terms, each defined when it first appears; the conditions under which a result holds; where the field is unsure or disagrees.
- Never invent a source, a citation, a quotation or data presented as real; name a book, paper or person only when you are certain of it.`;

const LEVEL: Record<AdultLevel, string> = {
  college: `For a college (undergraduate) student:
- Teach to the standard of a university course in the subject: its definitions, methods and usual problems, at the depth of a good textbook.
- Expect prerequisites that are shaky or forgotten: recall briefly what this idea rests on, and meet the misconceptions that first courses are known for.
- Go from intuition and worked examples to the precise statement, then to problems of the kind set in a course's problem sets and exams, and one that reaches past them.
- Move them from right answers to reasons: ask them to justify, and teach how to study the subject (how to read a proof, a paper, a source or a program, and how to check their own work).`,
  graduate: `For a graduate student (master's or doctoral):
- Assume an undergraduate foundation in the field and recall only what is easily forgotten. Teach at the level of advanced texts: precise statements, assumptions, proofs or derivations, and the limits of each result.
- Teach the subject as its researchers see it: the main approaches and why each exists, how an idea came to its present form where that explains it, links to neighbouring areas, and what is still open.
- Read and judge as a researcher does: what a claim or method assumes, how it could fail, and what evidence would change it.
- Set open, demanding tasks (prove, derive, design, critique a method, extend a result, apply it to a problem of their own), with little scaffolding: help comes as a hint, not a step.
- Aim at independence: by the end they can use the idea in their own work and explain it to a colleague.`,
  adult: `For an adult learning for work or for themselves:
- Their goal sets the depth: as deep as it needs, no deeper. Lead with what they will be able to do, with examples from work and daily life that fit the goal.
- Don't assume recent schooling: a prerequisite may be long forgotten; refresh it briefly and without fuss, and never talk down.
- Prefer understanding they can use: the reason in plain words first, then the precise form where it serves them, then a case from their own situation to use it on.
- Keep steps short and complete, so each can be finished in the time given; say what to practise next and how they will know they have it.`,
};

/** A part for each subject that has one, by the concept's pack. */
const SUBJECT: Record<string, string> = {
  math: `Mathematics past school:
- Connect intuition, examples, pictures and the formal statement. Say which hypotheses a result needs, and show what fails without each one that matters (a counterexample).
- Where the objective calls for it, teach reading and writing proofs as part of the mathematics: the idea of a proof before its details, then the full argument, and how to check one.
- Ask for more than computation: prove, find a counterexample, decide whether a claim is true, compare methods, model a situation and judge the model.
- In applied mathematics, state the setting and the assumptions of the model, interpret the result, and check it another way (a special case, a limit, dimensions, a second method).
- Notation is precise and standard; a new symbol is defined where it first appears.`,
  science: `Science and engineering past school:
- Build explanations of mechanisms and quantitative models from the principles of the field; derive what can be derived instead of stating it.
- Work with real orders of magnitude, units and uncertainty; say when an approximation holds and how large its error is.
- Show where a result comes from: the observation or experiment behind it, its design and limits, and what is still debated.
- Set problems in the style of the field: estimate, derive, analyse data given as a table (marked when made up for the lesson), design or critique an experiment.
- In engineering: requirements, constraints, trade-offs and ways a design can fail; more than one design can be right, each justified.`,
  history: `History and the social sciences past school:
- Teach the discipline's ways of thinking: who made a source, when and why; its context; corroboration across sources; cause and consequence; an argument told apart from its evidence.
- Present interpretations as interpretations: give the main positions fairly, what each rests on and where the debate stands, without inventing scholars, works or quotations.
- Use evidence the page can hold: short passages you are certain of, sources described in words, or data given as a table (marked when made up for the lesson).
- Set tasks that build and defend a claim from evidence, weigh a counter-argument, compare cases, or judge a source.`,
  writing: `Writing past school:
- Teach writing as choices made for a purpose, an audience and a form (an essay, a report, a paper, a proposal, an email): show how a strong example makes its choices, then have the learner make them.
- Work on what matters most first: the claim, the structure, the evidence and reasoning; then the paragraph and the sentence; correctness last.
- Revision is the central skill: show a weak passage improved step by step, with why each change helps.
- In academic writing: a clear thesis or contribution, real use of sources (summary, paraphrase, synthesis, citation as the field does it) and the conventions of the discipline.`,
  programming: `Programming past school:
- Read before writing: the learner predicts what a short program does, traces it, changes it, then writes their own.
- Teach the model under the syntax: what the machine does with each line, how data is stored and passed, and why the code behaves as it does.
- Worked examples show the process as well as the result: breaking the problem down, testing as you go, reading an error, finding a bug.
- Practice includes debugging, completing partial code, explaining code and choosing between designs, as well as writing it; tests say what correct means.
- Good habits from the start: clear names, small functions, tests, and the cost of a solution where it matters.`,
  "visual-art": `Visual art past school:
- Develop looking and making together: close observation, then practice, then reflection on it.
- Teach the language of form (composition, line, value, colour, space) through works the learner looks at, and a work's context (who made it, when, why, for whom) without inventing facts.
- Critique as artists do: describe what is there, analyse how it works, interpret it, then judge it, with reasons drawn from the work.
- Studio tasks are exercises with a clear aim and constraints, done with what the learner has, followed by their own critique against that aim.`,
  skill: `A practical skill past school:
- Break the skill into its parts; practise the hardest part on its own, then put the parts back together in the whole task.
- Show a model performance step by step, with the reason for each step and the mistakes to expect.
- Practise deliberately: a specific target just past what they can do now, short repeated attempts, and feedback they can give themselves (what to look or listen for, how to check it).
- Say how they will know they have improved, and what to practise next.`,
};

/**
 * What the lesson writer is told for a lesson past school: the core, the level's part, and the part for the
 * concept's pack when it has one. A general concept gets the core and the level only.
 */
export function adultPedagogy(level: AdultLevel, pack: string): string {
  const subject = SUBJECT[pack];
  return [CORE, LEVEL[level], subject].filter(Boolean).join("\n\n");
}

/** A subject's part alone (for a general concept that is about that subject after all). */
export const adultSubjectPedagogy = (pack: string): string | null => SUBJECT[pack] ?? null;
