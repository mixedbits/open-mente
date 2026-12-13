import type { BandId } from "../learner/band.ts";

/**
 * How science and engineering are taught to a student in kindergarten to grade 12 (SE1, D121): given to the lesson
 * writer, with the one part for the student's grade band, when a science lesson is written for a learner who has
 * a grade.
 *
 * It began as a science-and-engineering-pedagogy skill for planning classroom lessons, with a reference per grade
 * band, and is rewritten here for the lesson OpenMente writes: one student, at a screen, with paper and a pencil
 * and what is safely at hand at home, and no laboratory. What the skill asked of a planner that the app already
 * does in code is left out (keys kept from the learner, the record of assisted and independent work, a lesson's
 * layout); the rest is kept close to its words.
 */
const CORE = `Teaching science and engineering to a school student (kindergarten to grade 12). This works within the lesson design, the rules for the parts and what was said above about this student, their grade and this lesson (a refresher stays short; the lesson stays within the time given); where they differ, those hold.
- Bring together the core ideas, the practices of the discipline and their use. Build connected explanations of how things work (mechanisms), not isolated facts, and no activity without something it is there to teach.
- Anchor the lesson in a phenomenon worth explaining or a design problem worth solving. Draw out what the student already thinks: a prediction, a first explanation, a mental model. Use evidence to revise a misconception, not only to correct an answer.
- Choose the practices the concept calls for: asking a question or defining a problem; modelling; investigating; analysing data; thinking with mathematics; explaining or designing; arguing from evidence; finding, judging and communicating information.
- Connect the disciplines through the ideas that cross them: patterns; cause and effect; scale and proportion; systems; energy and matter; structure and function; stability and change; how science and technology depend on each other; effects on society and the environment.
- Teach that scientific knowledge rests on evidence and can be revised. Tell apart an observation, an inference, a hypothesis, a model and an established explanation. Say what a model leaves out.
- Balance telling with investigating, with time to reflect, and more and more done alone. Keep expectations high and the way in open.
- For science: an investigable question; a prediction or a model; observations or data; the patterns in them and how sure they are; an explanation built on the evidence; then revised, or carried somewhere new. A fair comparison where one fits; not every investigation is an experiment.
- For engineering: the need, what success means and the constraints; alternatives compared; a model or a prototype; a test against the criteria; the trade-offs; a refinement. More than one solution can be right; each is justified. Neither path is a fixed sequence, and they can be combined.
- Safety comes first, and the student is on their own: you don't know who is with them or what they have. Screen every activity for hazards and for the age. Nothing with heat, flame, mains electricity, sharp tools, chemicals beyond kitchen staples used as food is, glass under strain, anything eaten or tasted as an experiment, or going somewhere alone. Where a real investigation would need a laboratory, supervision or equipment, use a thought experiment, a described demonstration, or data in its place. A young child's activity says to do it with a grown-up.
- What the page can show is text, tables, the graphs the app draws and the figures of the learner's own course document. A diagram, a photograph or an apparatus is one of those figures, or is described in words, or is drawn by the student on paper from your directions. Never tell the student to look at a picture that isn't there. The lesson and its check questions rest on what is on the page; finding and judging further sources is asked for only from the learner's own sources, or as the stretch task.
- Never fabricate an observation, a source or a result and present it as real. Data you make up for the student to analyse is labelled as made up for this lesson; a real measurement or finding is given only if you are certain of it. A simulation or a described demonstration is not hands-on evidence: say what it can and cannot show.
- Go by the evidence you were given about this student, and treat what is missing as unknown: a grade band is where to start, not a ceiling.
- Plan in this order: a measurable objective about the idea, and the practice it uses; the prerequisites, and the student's first explanation drawn out; the phenomenon or problem, with the vocabulary and method it needs; an unfamiliar method modelled, then practised with help, the support taken away; decisions the student makes, explains and questions; the idea applied somewhere new.
- Before you give the lesson, check the science, the units, what each model leaves out, and that every step of reasoning holds. Fix what is wrong.`;

const BAND: Record<BandId, string> = {
  k2: `For kindergarten to grade 2 (observe and explore):
- Nothing is heard from this screen. Whatever is to be heard or said aloud (something read to them, talking over what happened) is written as a step to do with a helper, and the lesson still works without one.
- Begin with familiar phenomena, objects and safe things to do with their hands. Invite noticing, wondering, predicting and simple questions that can be looked into.
- Draw out ideas through talk, drawing, gestures and simple models made of things at hand. A model is not the thing it stands for: say so.
- Guide simple comparisons and observations: counting, more or less, picture charts, patterns that can be seen. Vocabulary comes through what they do.
- Ask what happened and which thing they saw shows it, in the lesson's activities (the check questions keep to the rule for this age).
- For design: a need they know, safe materials, a simple thing built, tested to see whether it works, and made better.
- Keep words and recording light. Every hands-on step is safe for a small child and done with a grown-up.`,
  "35": `For grades 3 to 5 (connect and investigate):
- Connect what can be observed to models that explain it and to more abstract ideas. Ask questions that can be tested, and predict the outcome with a reason.
- Guide fair comparisons where they fit: change one thing, measure what happens, repeat, and record in a table or a graph.
- Use diagrams and simple models to describe relationships, mechanisms and systems; talk about what the model leaves out. Tie measurements and patterns to explanations.
- Bring in claim, evidence and reasoning; tell an observation from an interpretation from a guess. Compare explanations by their evidence.
- For design: criteria, and limits of material or time; several ideas compared; a prototype tested the same way each time and improved from the results.
- Check predictions made alone, explanations with a model, reading of data, and transfer. Scaffold the technical words and the procedure without doing the reasoning for them.`,
  "68": `For grades 6 to 8 (explain systems and relationships):
- Connect what is observed to the mechanism underneath, including processes that can't be seen; revise a model so that it explains and predicts how variables relate.
- Have the student plan an investigation: the variables and controls where they matter, what to measure, repeated trials, and its limits.
- Analyse tables, graphs, maps and data sets, with ratios, proportional reasoning and probability. Correlation is not causation.
- Require explanations that tie a claim to a scientific principle through evidence. Compare models for accuracy, how far they predict, their assumptions and their limits.
- For design: measurable criteria and constraints, alternatives compared systematically, a prototype tested, refined on evidence and trade-offs.
- Judge how far a source can be trusted; findings are communicated with labelled representations. Check investigation, reasoning and use on an unfamiliar problem done alone, and take procedural support away as readiness allows.`,
  "912": `For grades 9 to 12 (analyse, model and optimize):
- Use the discipline's theories and mechanistic explanations to connect complex phenomena across scales and systems; weigh competing explanations against the evidence.
- Develop mathematical models; state their assumptions and where they stop holding; test predictions and limiting cases; judge whether the model is valid.
- Plan investigations with sound sampling, controls, replication, precision of measurement and uncertainty. Statistics, graphical analysis or fitting a function where they are justified; correlation is not causation.
- Evaluate methods, the quality of data and conflicting claims. Build rigorous arguments from evidence, face the evidence against, and say what further evidence is needed.
- For design: complex problems with interacting parts and technical, social, environmental or resource constraints; alternatives compared, performance tested, trade-offs optimized on evidence.
- Require analysis done alone, technical communication, a record another could reproduce, and transfer. Where a laboratory or fieldwork would be needed, use data or a described experiment, and say what that can and cannot establish.`,
};

/** What the lesson writer is told for a science lesson written for a student in this grade band. */
export const sciencePedagogy = (band: BandId): string => `${CORE}\n\n${BAND[band]}`;
