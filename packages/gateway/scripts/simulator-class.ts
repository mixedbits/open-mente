/** Local mobile preview only. Never open a learner's home or accept a database path. */
import { Store } from "../src/state/store.ts";

const store = new Store(":memory:");
try {
  store.saveProfile({
    name: "Demo learner",
    language: "en-US",
    timezone: "UTC",
    slots: [{ weekday: 2, start: "19:00", minutes: 60 }],
  });
  const learner = store.currentLearnerId();
  const goal = store.createGoal({
    kind: "competence",
    statement: "Linear algebra",
    why: "Understand transformations",
    weeklyHours: 1,
    selfEstimate: "some",
    selfEstimateNote: "Know vectors",
    targetLevel: "proficient",
    targetNote: "Apply matrices",
    mode: "strict",
    language: "en-US",
  });
  const concept = store.addConcept(goal.id, {
    title: "Matrices as linear maps",
    pack: "math",
    masteryCriteria: "Find the output of a diagonal matrix.",
  });
  store.addCard(concept, "Where does (3, 4) land?", "The output is (6, 12).");
  const course = store.listGoals().find((g) => g.id === goal.id);
  if (!course || store.learnerOf(course.id).id !== learner) throw new Error("Class unavailable");
  const step = store.concepts(course.id).find((c) => c.id === concept);
  const card = store.allCards(course.id).find((c) => c.conceptId === concept);
  if (!step || !card || store.currentLearnerId() !== learner) throw new Error("Lesson unavailable");
  const preview = JSON.stringify({
    course: course.statement,
    title: step.title,
    goal: step.masteryCriteria,
    explanation:
      "A diagonal matrix with entries 2 and 3 doubles the first coordinate and triples the second.",
    question: card.front,
    answer: card.back,
  });
  if (Buffer.byteLength(preview) > 350) throw new Error("Preview too large");
  process.stdout.write(preview);
} finally {
  store.close();
}
