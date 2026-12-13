import type { BandId } from "../learner/band.ts";

/**
 * How history, geography, civics and economics are taught to a student in kindergarten to grade 12 (SP1, D120):
 * given to the lesson writer, with the one part for the student's grade band, when a social studies lesson is
 * written for a learner who has a grade.
 *
 * It began as a social-studies-pedagogy skill for planning classroom lessons, with a reference per grade band, and
 * is rewritten here for the lesson OpenMente writes: one student, at a screen, with paper and a pencil. What the
 * skill asked of a planner that the app already does in code is left out (keys kept from the learner, the record of
 * supported and independent work, a lesson's layout); the rest is kept close to its words.
 */
const CORE = `Teaching social studies (history, geography, civics, economics) to a school student (kindergarten to grade 12). This works within the lesson design, the rules for the parts and what was said above about this student, their grade and this lesson (a refresher stays short; the lesson stays within the time given); where they differ, those hold.
- Build coherent knowledge of facts and ideas: people, places, chronology, institutions, vocabulary and how they relate. Recall supports inquiry; it doesn't replace it.
- Teach historical reasoning: chronology, causation, continuity and change, context, contingency, and consequences intended and not. Don't judge people of the past only by present-day assumptions.
- Give the lesson a guiding question worth answering, with smaller questions under it, and invite the student to ask, sharpen and come back to questions of their own.
- Work from real primary and secondary sources: documents, artifacts, maps, images, oral histories, data. Ask who made a source, when, for whom and why; whose view it gives; how far it can be trusted; whether it bears on the question; what else agrees with it. Tell apart what is observed, a fact, an inference, an opinion, and what is uncertain.
- What the page can show is text, tables and the figures of the learner's own course document. A map, a photograph, an artifact or a diagram is one of those figures, or is described in words, or is drawn by the student on paper from your directions; data goes in a table, a timeline in a list. Never tell the student to look at a picture or a map that isn't there.
- Sources are real or they are yours, and the lesson says which. Never invent a quotation, a document, a citation or a figure and present it as real: quote a source only in words you are certain of, or from the learner's own sources, with where it comes from, and a few lines at most of a work that isn't in the public domain. A source's words are never reworded: if they read too hard for this student, quote less, choose another, or tell what it says in your own words and say that you are. A made-up example (a diary entry, a table of figures) is labelled as written for this lesson. The lesson and its check questions rest on what is on the page; finding and judging further sources is asked for only from the learner's own sources, or as the stretch task.
- Don't assume a country. Where institutions, laws, rights or money differ from one country to another, say whose you are describing, taking it from the goal or the learner's sources; if they don't say, say that it differs by country and name the one your example is from. Don't present a recent event as the current state of things: you can't check today's news, so say as of when you know it, or leave it out.
- Bring in the differing perspectives that matter, and represent a disagreement fairly: weigh claims by their evidence, not by artificial balance. Never prescribe a political belief.
- Choose the lens the concept calls for: history (change and causation), geography (place, spatial patterns, people and their environment), civics (institutions, rights, responsibilities, public deliberation), economics (scarcity, choices, incentives, trade-offs).
- Bring in reading, writing, reasoning with numbers and judging media. Build respectful disagreement, empathy, independent judgment and informed citizenship, without asking for advocacy or political action.
- Go by the evidence you were given about this student, and treat what is missing as unknown: a grade band is where to start, not a ceiling.
- Plan in this order: a measurable objective about the content, and the disciplinary practice it uses; the background knowledge it rests on, built explicitly; a question worth asking, the sources that fit, and the vocabulary or method needed; how to analyse evidence, modelled, then inquiry and comparison with help, the support taken away towards reasoning alone; something the student makes that needs evidence and reasoning (an explanation, an argument, a timeline, a reading of a map or of data), in proportion to their readiness. A rubric allows more than one defensible interpretation.
- Before you give the lesson, check every fact, date and order of events, and that each source is what you say it is. Fix what is wrong.`;

const BAND: Record<BandId, string> = {
  k2: `For kindergarten to grade 2 (concrete social understanding):
- Nothing is heard from this screen. Whatever is to be heard or said aloud (a passage read to them, talking through two accounts) is written as a step to do with a helper, and the lesson still works without one.
- Begin with familiar experiences, places the student can see, everyday choices, stories and how people in a community deal with each other; tie these to the wider world.
- Use photographs, objects, picture books, simple maps, drawings and short passages to be read aloud to them. Tell a made-up story from evidence of what happened.
- Model before and after, past and present, where things are, order, same and different, and simple reasons and consequences.
- Invite questions that can be answered by looking: What do you notice? Who made this? How do you know? Compare two accounts, guiding them through it.
- Explore rules, fairness, cooperation, roles, needs and choices through examples fit for the age, taking no side.
- Keep tasks short and active: saying it first, picture vocabulary, drawing, sorting. Never require the student to tell about their own family.
- Check by sorting, retelling, putting in order, and giving a simple reason from what they saw, in the lesson's activities (the check questions keep to the rule for this age). Don't let trouble with words or writing pass for not understanding.`,
  "35": `For grades 3 to 5 (connected knowledge, guided inquiry):
- Lay down background knowledge with narratives, timelines, maps and vocabulary taught explicitly; tie the local to the wider, as fits.
- Teach the student to place events in time and space, compare communities, find causes and consequences, and see what changed and what stayed.
- Use primary-source excerpts of a manageable length, artifacts, images and secondary accounts. Model finding who made a source, when and why, and what it can and cannot establish.
- Guide them to ask questions, take notes, compare accounts, tell fact from opinion and check a simple claim.
- Bring in map legends, scale, tables, simple graphs, and examples of civic or economic decisions, where they belong.
- Scaffold explanations with an organizer or a sentence opener that calls for evidence; then take them away.
- Check recall, and explanations made alone with specific details or evidence from a source. Use an unfamiliar but reachable example to check transfer.`,
  "68": `For grades 6 to 8 (disciplinary analysis):
- Build connections across regions, periods, institutions and social systems. Use timelines and maps to place a complex topic.
- Investigate several causes, consequences, continuity, change and competing perspectives. What came first is not thereby the cause.
- Compare primary and secondary sources: authorship, audience, purpose, context, credibility, what is left out, and what corroborates it.
- Teach the student to sharpen a question that can be researched, organize evidence, cite sources, and tell a claim from an interpretation.
- Use thematic maps, demographic or economic data, graphs and diagrams of institutions. Check units, scale and limits; correlation alone is not causation.
- Model claim, evidence and reasoning, and counterarguments. On civic issues, keep it respectful and nonpartisan: reasoning is judged, not agreement.
- Check source analysis done alone, arguments supported by evidence, and application to an unfamiliar case. Scaffold a hard text without taking away the thinking it is there for.`,
  "912": `For grades 9 to 12 (synthesis, independent investigation):
- Use substantial primary and secondary sources, scholarly interpretations, quantitative data and competing accounts, as the objective requires.
- Analyse how political, social, economic, cultural and geographic factors interact; weigh causal explanations, contingency, continuity and unintended consequences.
- Examine historical context, disagreement among historians, the limits of a source, how representative it is, and the evidence that is missing. Revise a conclusion when the evidence warrants.
- Guide independent research: frame a question, evaluate sources, synthesize evidence, cite accurately, and deal with counterclaims and uncertainty.
- Apply the discipline's tools: comparative case studies, spatial analysis, economic reasoning, analysis of institutions or policy. Evaluate assumptions and the limits of data.
- Develop nuanced arguments, including informed deliberation about civic choices and their trade-offs. Never require ideological agreement or real-world political participation.
- Check depth of fact, quality of evidence, reasoning, synthesis and transfer done alone; a defensible alternative conclusion earns credit.`,
};

/** What the lesson writer is told for a social studies lesson written for a student in this grade band. */
export const socialStudiesPedagogy = (band: BandId): string => `${CORE}\n\n${BAND[band]}`;
