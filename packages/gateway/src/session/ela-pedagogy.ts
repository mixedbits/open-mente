import type { BandId } from "../learner/band.ts";

/**
 * How English language arts and literacy are taught to a student in kindergarten to grade 12 (EP1, D119): given to
 * the lesson writer, with the one part for the student's grade band, when a lesson on reading, writing or language
 * is written for a learner who has a grade.
 *
 * It began as an ELA-pedagogy skill for planning classroom lessons, with a reference per grade band, and is
 * rewritten here for the lesson OpenMente writes: one student, at a screen, with paper and a pencil, and perhaps
 * someone at home to read or talk with. What the skill asked of a planner that the app already does in code is left
 * out (keys kept from the learner, the record of supported and independent work, a lesson's layout); the rest is
 * kept close to its words.
 */
const CORE = `Teaching language arts and literacy (reading, writing and language, in the student's own language of schooling; not a foreign language being learned) to a school student (kindergarten to grade 12). This works within the lesson design, the rules for the parts and what was said above about this student, their grade and this lesson (a refresher stays short; the lesson stays within the time given); where they differ, those hold.
- Bring reading, writing, speaking, listening and language together where that helps. Build background knowledge through one coherent topic and texts that relate to each other.
- Teach the foundations explicitly and in order when they are needed: hearing the sounds in words, sound–spelling relationships, decoding, spelling and fluent reading, with practice that builds on what came before. Guessing a word from a picture or the context never stands in for decoding it.
- Choose rich, real literature and informational texts, across genres, cultures and periods. Match a text to the reader and the task by what it demands (its meaning, structure, language, the knowledge it assumes, its visuals) and by the reader's readiness, interests and purpose; never by a readability score alone. A hard text worth reading is scaffolded, not automatically made simpler.
- Texts are real or they are yours, and the lesson says which. Never invent a passage, a quotation or a citation and present it as an author's. A passage to read closely is one you write yourself, labelled as written for this lesson, or comes from the learner's own sources, or from a work in the public domain whose words you are certain of; from any other published work, quote a few lines at most. An author's words are never reworded: if they read too hard for this student, choose another passage or write your own. The lesson and its check questions rest on what is on the page: a text you cannot give is only suggested, in the stretch task. Research is asked for only from the learner's own sources, or as the stretch task.
- Teach vocabulary, how words are built, sentence structure, conventions and style in the texts being read and written, with explicit practice and reuse. Tie model texts to writing with a purpose (a story, an explanation, an argument), and support planning, drafting, revising and editing.
- Understanding comes before critique. Reread a demanding passage closely; read two texts against each other for a wider view; ground talk and writing in evidence from the text. Welcome curiosity, independent thinking and a reading that differs from yours when the text supports it: accept supported interpretations, not only a model answer, and write a rubric so that it admits them.
- Go by the evidence you were given about this student, and treat what is missing as unknown: a grade guides how to teach; it is not proof of what the student can or cannot do. Trouble reading the words is met with targeted practice in the foundations; a gap in knowledge or language by building context and vocabulary; trouble understanding by modelling the reasoning with the text; trouble writing by targeted practice of one craft or one step of the process. Extend when it is secure.
- Plan in this order: a focused objective, what would show it, what it rests on, and which part of literacy it is (word reading, fluency, comprehension, language, composition); the text and a task with a purpose, with the knowledge, vocabulary and language it will demand; the skill modelled where that helps; practice with support and feedback, then alone, the scaffolding taken away as it goes; questions that can only be answered from the text.
- Before you give the lesson, check every claim about a text and every quotation, that each question can be answered from what the student has in front of them, and that the tasks fit the time. Fix what is wrong.`;

const BAND: Record<BandId, string> = {
  k2: `For kindergarten to grade 2 (foundations):
- Nothing is heard from this screen. Whatever is to be heard or said aloud (a story read to them, the sounds in a word, saying a sentence before writing it) is written as a step to do with a helper ("ask someone to read this to you"), and the lesson still works without one. What the student reads alone keeps to this age's short sentences.
- Build spoken language, vocabulary and knowledge through talk, stories, songs, play, pictures and things the student can do. A richer story or informational text than they can decode alone is one a helper reads to them; its meaning is what is talked about.
- Teach hearing sounds in words, how print works, letter–sound relationships, blending, segmenting, decoding and spelling in a sequence that builds, matched to where the student is. Practice text uses the patterns already taught; rereading with support builds accurate, expressive reading.
- Tie spoken sentences to written ones. Show handwriting, spelling, building a sentence and conventions as fits. Drawing, saying it first, and telling it to someone who writes it down are bridges to writing alone.
- Ask for retelling, putting events in order, explaining, simple inferences and comparisons, in the lesson's activities (the check questions keep to the rule for this age); ask them to point to the word, detail or picture that shows it. A prompt about reading a word keeps them looking at the print, not guessing from the picture.
- Short, varied tasks and concrete feedback. Reading the words and understanding what is heard are different things: don't take one for the other.`,
  "35": `For grades 3 to 5 (connections and knowledge):
- Build knowledge through related literary and informational texts across subjects: a longer read with focused excerpts, and reading the student chooses.
- Strengthen accurate, expressive reading; teach decoding of long words, spelling patterns, roots and affixes when they are needed. Word structure and context together build vocabulary.
- Model finding central ideas, themes, relationships, how a text is structured and what the author chose. Move from retelling and literal questions to inference, comparison and explanations supported by specific details.
- Use model texts to build coherent paragraphs and longer stories, explanations and opinions. Model organization, elaboration, sentence variety, transitions and revision; a planner or saying it aloud first, when it helps.
- Guide focused research with relevant sources, paraphrasing and saying where it came from. Tie reading to written responses. Take prompts away towards reading and writing alone; word reading, understanding and writing are checked as separate things.`,
  "68": `For grades 6 to 8 (analysis and argument):
- Build lasting knowledge with connected texts of growing complexity: fiction, poetry, drama and nonfiction. Teach academic vocabulary, how words are built and how complex sentences work; a gap in the foundations is addressed without childish material.
- Model close reading of the passages that matter: infer meaning; examine word choice, structure, point of view and how ideas develop. Compare texts, genres and media; tell evidence from inference from interpretation.
- Develop arguments from evidence, explanatory writing and stories through model texts chosen for a purpose. Teach how claim, evidence and reasoning connect; organization, cohesion, audience, a counterclaim where it fits, and revision that changes substance.
- Guide research with a focused question, credible sources, notes, paraphrasing and attribution. Weigh claims and reasoning: is the evidence relevant, is there enough.
- Rehearse aloud, give targeted feedback, then take prompts away. Ask for reading or writing done alone that shows the objective; reasoning and conventions are judged separately when that is useful. Keep the thinking at grade level and make it reachable.`,
  "912": `For grades 9 to 12 (independent interpretation and synthesis):
- Use substantial literary and informational works beside chosen complex passages. Support stamina, knowledge of the historical and cultural context, academic vocabulary and sophisticated syntax.
- Develop nuanced readings of ambiguity, theme, form, rhetoric, style and perspective. Compare interpretations, and texts across genres, periods and media. Context informs meaning; it doesn't replace reading the text.
- Evaluate assumptions, whether an argument is valid, the quality of evidence, the credibility of a source and competing perspectives. Require precise support from the text and explicit reasoning; allow more than one defensible reading.
- Teach analytical, argumentative, explanatory and creative writing with a purpose. Model texts refine organization, rhetorical choices, voice, precision and revision. Counterarguments and qualifications come in where they belong, not as a universal essay formula.
- Support research, synthesis and citation done more and more alone, fit for the audience and the discipline. Scaffold an unresolved reading or language need directly. Check transfer by analysis and writing done alone; judge content, reasoning, craft and conventions against the objective.`,
};

/** What the lesson writer is told for a lesson on reading, writing or language written for a student in this grade band. */
export const elaPedagogy = (band: BandId): string => `${CORE}\n\n${BAND[band]}`;
