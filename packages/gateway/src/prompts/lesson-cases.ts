import type { ConceptView, Goal, Grade } from "../state/store.ts";

/** A lesson's goal and concept, as a test needs them for its writer's instructions. */
export interface LessonCase {
  name: string;
  goal: Goal;
  concept: ConceptView;
  figures: boolean;
}

function lessonCase(name: string, statement: string, grade: Grade | null, pack: string, title: string, figures = false, language = "en"): LessonCase {
  const goal = { statement, language, audienceGrade: grade, targetLevel: "proficient", targetNote: null } as unknown as Goal;
  const concept = { pack, title, masteryCriteria: "Can do it.", openMisconceptions: [] } as unknown as ConceptView;
  return { name, goal, concept, figures };
}

/** Lessons of several subjects and grades, with geometry and figures on and off (PX5: the default template is checked on them). */
export const LESSON_CASES: readonly LessonCase[] = [
  lessonCase("adding, grade 1", "Learn to add", "1", "math", "Adding within 10"),
  lessonCase("eigenvalues, adult", "Become competent at linear algebra", null, "math", "Eigenvalues and eigenvectors"),
  lessonCase("limits, college", "Learn calculus", "college", "math", "Limits"),
  lessonCase("triangle area, grade 7", "Learn geometry", "7", "math", "Area of triangles"),
  lessonCase("triangle area with figures", "Learn geometry", "7", "math", "Area of triangles", true),
  lessonCase("shapes, kindergarten", "Learn shapes", "K", "math", "Circles and squares"),
  lessonCase("newton, grade 10", "Learn mechanics", "10", "science", "Newton's second law"),
  lessonCase("cells, adult", "Learn biology", null, "science", "Cell membranes"),
  lessonCase("loops", "Learn Python", null, "programming", "For loops"),
  lessonCase("estates-general", "Learn the French Revolution", null, "history", "The Estates-General"),
  lessonCase("gothic cathedrals", "Learn medieval history", "9", "history", "Gothic cathedrals and their builders"),
  lessonCase("vermeer", "Learn Dutch painting", null, "visual-art", "Vermeer's light", true),
  lessonCase("essays, grade 5", "Write better essays", "5", "writing", "Topic sentences"),
  lessonCase("poetry, grade 3", "Read poems", "3", "general", "Rhyme in poetry"),
  lessonCase("statistics, general", "Learn statistics", null, "general", "Mean and median"),
  lessonCase("spanish, general", "Aprender estadística", null, "general", "Media y mediana", false, "es"),
  lessonCase("public speaking", "Speak in public", "graduate", "general", "Pausing"),
];
