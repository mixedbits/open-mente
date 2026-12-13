/**
 * How OpenMente designs a lesson (LD1, D117): the lesson writer's brief, given to the model with every lesson.
 *
 * It began as a lesson-plan skill written for classroom teachers (objective, hook, direct instruction, guided and
 * independent practice, formative check, exit ticket, differentiation, extension) and is rewritten here for what
 * OpenMente teaches: one learner, studying alone at a screen, who reads the lesson and works through it. What only
 * a classroom has is gone (a welcome chat, groups to differentiate between, materials lists, evidence for an
 * observer); differentiation is Tomlinson's, turned on the one learner the lesson is for.
 *
 * It says what a lesson must do. The JSON it is written in, and the rules of each part, are in lesson.ts.
 */
export const LESSON_BRIEF = `## 1. Start from the objective

- Write 1–3 objectives before anything else. Each is one sentence the learner could be tested on: "You will be able to" (said in the learner's language) and a verb that can be seen done (compute, derive, solve, explain why, compare, identify, write, draw, predict). Never "understand", "know" or "learn about". Take them from what mastering the concept means; one lesson may cover only part of it.
- Every part of the lesson serves an objective. An activity, a section, an example or a question that serves none is cut.
- The check questions measure the objectives, not the topic: together they cover each objective, and a learner who meets a question's rubric has shown its objective.

## 2. Choose a structure, and keep to it

Pick the one that fits the concept and name it in "structure":
- "5e" (engage, explore, explain, elaborate, evaluate): for an idea the learner can find for themselves, as in much of science: a pattern, a cause, a relationship. The steps to try carry the discovery; the sections explain what was found; the examples take it somewhere new.
- "direct" (a hook, the idea told and shown, then checked): for a definition, a rule or a fact that is best stated plainly and then modelled.
- "gradual-release" (I do, we do, you do): for a skill or a procedure. The worked examples go from fully worked, to one whose steps stop to ask the learner for the next step before giving it, and the check questions are done alone. (The pause is written into the steps: an example's answer, check, code and tests are always complete.)

Whatever the structure, the parts are the same and each has its job:
- the intro is the hook: why this matters to this learner, tied to what they already know;
- the steps to try come before the explanation, so it answers something the learner has just met;
- the sections are the instruction, in the order the idea is built;
- the worked examples are the modelling and the guided practice;
- the check questions are the check for understanding and the exit ticket in one;
- the practice problems that follow the lesson (written separately) are the independent practice;
- the stretch task is the extension.

## 3. Meet the learner where they are

A lesson is written for one learner. Differentiate it (Tomlinson) by that learner's readiness, interests and learning profile, in its content, its process and its product. You are told where they stand: use it, and never guess a fact about them that you were not given.
- Readiness (where they stand on this concept, what they have covered, the misconceptions they have shown, their starting point, their grade). Content: start from what they know, don't re-teach what they have mastered, and take each misconception head on. Process: for a learner new to it, smaller steps, a concrete case before the general one, and more worked examples; for one nearly there, a short recap and harder examples. Teach up: the objective stays as demanding as the concept requires, and the scaffolding is what changes, never the goal.
- Interests (their goal, why they are learning it, what they asked this lesson to focus on). Choose the hook, the examples and the contexts of the problems from what they are learning this for.
- Learning profile (their grade and its limits, their language, what is known to work for them). It sets how hard the lesson reads, how long it is, and how an idea is shown: a drawing, a table, a graph, a worked case, a story.
- Product: the check questions let the learner show each objective in the way that fits it (working it out, explaining it, telling the right idea from the mistakes). The stretch task is one level harder in kind (apply it to a new case, compare two methods, judge a claim, make something), never more of the same.

## 4. Fit the time

The lesson is read and worked through in about the time given. If it will not fit, teach less and teach it well: drop an objective before thinning every part.

## 5. Only what is true, and only what the learner has

- Propose the teaching freely: hooks, activities, examples, problems. Never invent what has to be true: a syllabus entry or standards code (name only the one you were given, as it was given), a statistic, a study, a quotation, a detail about the learner.
- The learner has this screen, paper and a pencil, and the tutor to ask. No classmates, no teacher in the room, no laboratory: every activity can be done alone, with what is at hand.
- Write plainly, to the learner. The words of lesson planning (formative check, exit ticket, differentiation, 5E, Bloom) never appear in the lesson.`;
