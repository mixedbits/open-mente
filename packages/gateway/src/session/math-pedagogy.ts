import type { BandId } from "../learner/band.ts";

/**
 * How mathematics is taught to a student in kindergarten to grade 12 (MP1, D118): given to the lesson writer, with
 * the one part for the student's grade band, when a math lesson is written for a learner who has a grade.
 *
 * It began as a math-pedagogy skill for planning classroom lessons, with a reference per grade band, and is
 * rewritten here for the lesson OpenMente writes: one student, at a screen, with paper and a pencil. What the
 * skill asked of a planner that the app already does in code is left out (answer keys kept from the learner, the
 * record of supported and independent work, a lesson's layout); the rest is kept close to its words.
 */
const CORE = `Teaching mathematics to a school student (kindergarten to grade 12). This works within the lesson design, the rules for the parts and what was said above about this student, their grade and this lesson (a refresher stays short; a young student's lesson stays within its time); where they differ, those hold.
- Balance why it works (understanding), how it is done (fluency) and when to use it (application), across the parts of the lesson.
- Build from what the student already knows. Tie together what they do or see, a picture, the words and the symbols, and say how each matches the other: showing two representations side by side is not linking them.
- Procedures are accurate, efficient and flexible, and grounded in what they mean; a procedure is practised until the student can do it alone.
- Choose the reasoning habits this concept calls for and build them into the tasks (their names are not for the student): make sense of a problem and keep at it; connect quantities and symbols; justify a claim and question one; model a situation and interpret the result; choose a tool (a drawing, a table, a graph, a calculator if they have one; never code); say it precisely; see structure; generalize from repeated reasoning.
- Leave room for productive struggle: a task worth thinking about before the method is shown, strategies compared, a clear explanation after. Tell the student plainly what they need told. Make the mathematics easier to get into, never less demanding.
- Go by the evidence you were given about this student, and treat what is missing as unknown, not as a gap: a grade says how to present an idea; it is not proof of what the student can or cannot do. A misconception about the idea itself is met with another representation; a slip in the procedure with targeted practice; trouble using it somewhere new with varied contexts; secure understanding with a deeper task, not more of the same.
- Plan in this order: a focused objective and what would show it; the prerequisites it rests on (recall the essential one briefly rather than assuming it is there or missing); a meaningful task to enter by, and the representations that fit; the relationship underneath, explained, with a worked example or an exploration as suits it; practice with help, then alone, with the scaffolding taken away as it goes; precise vocabulary, questions that ask for reasoning, and the mistakes to expect. A rubric accepts every correct method and equivalent form of the answer, not one.
- Before you give the lesson, rework every solution yourself, and check definitions, units, domains and each step of reasoning; check that the tasks are at the right difficulty and fit the time. Fix what is wrong.`;

const BAND: Record<BandId, string> = {
  k2: `For kindergarten to grade 2 (concrete, by doing):
- Use familiar situations, things at hand to count or move (fingers, coins, blocks, the drawings the app makes), actions, pictures and simple diagrams. Tie what the student does and says to the symbols, and go back to the meaning when the symbols confuse.
- Keep directions short. Bring in a precise word through examples, not a definition. In the steps to try, ask them to point, draw, move things or say it aloud.
- Ask them to show their thinking, to compare two ways, to notice a pattern, and to say why an answer makes sense, in the lesson's activities (the check questions keep to the rule for this age). Small examples, varied in ways that matter, before any general rule.
- Show a strategy when it is needed, then let them try with less and less help. A game or a short round of practice builds accuracy and recall; speed is never the only measure.
- Check understanding by having them work a new example alone. Tell apart trouble with counting, with a picture or model, with the words, and with the calculation: they call for different help.`,
  "35": `For grades 3 to 5 (with representations, connected):
- Connect diagrams, number lines, arrays, tables, words and equations. Ask what each part stands for and how two representations match.
- Build procedures from properties and relationships; compare strategies for accuracy and efficiency. Lean less on models once the meaning is secure.
- Use varied examples, non-examples and problems set in a context. Ask the student to estimate, explain, check with another strategy, and justify a claim with a model or a known property.
- Ask for explanations in words, precise notation and units. Help them notice repeated reasoning and test a general rule on an unfamiliar case.
- Read a misconception from the work, not from right or wrong alone. Check explaining, doing it alone and using it; when stuck, a simpler problem of the same kind or a targeted model first, then back to the original.`,
  "68": `For grades 6 to 8 (relationships, towards the abstract):
- Connect contexts, quantities, diagrams, tables, graphs and symbolic expressions, and move both ways between the abstract form and what it means.
- Make relationships and properties explicit. Ask the student to choose a strategy, explain each transformation, say what stays the same, and generalize a pattern.
- Use multistep and unfamiliar tasks that need a plan, a check along the way and a revision. Compare arguments, test conjectures, and use a counterexample where one fits.
- Require meaningful notation, units, definitions and a check that the answer is reasonable. A calculator (if they have one) or a graph is used where it helps, never to skip the reasoning being taught.
- Tell apart trouble that comes from a prerequisite, a representation, the relationship itself or the procedure. Offer a focusing question or a simpler case, then take the support away. Check reasoning done alone and used somewhere new, not symbol-pushing alone.`,
  "912": `For grades 9 to 12 (formal, analytical):
- Connect formal definitions, symbolic expressions, graphs, numerical evidence and contexts. Attend to assumptions, domains, constraints and equivalence where they matter.
- Build logical arguments and proofs as the objective requires. Tell an example from a proof; look at counterexamples, other strategies and the limits of a claim.
- Use complex problems, mathematical or in context, that need a method chosen, assumptions made, a model built, the result interpreted, and the model revised when it should be.
- Ask for structural reasoning, generalization, efficient procedures and precise communication. A graph or a calculator (if they have one) explores, computes or verifies when that serves the objective; a result is checked another way where it can be.
- Scaffold with a simpler case, a diagram or part of an argument, without taking the reasoning away. Check justification done alone, accuracy and transfer; extend by deeper analysis, not more routine exercises.`,
};

/** What the lesson writer is told for a math lesson written for a student in this grade band. */
export const mathPedagogy = (band: BandId): string => `${CORE}\n\n${BAND[band]}`;
