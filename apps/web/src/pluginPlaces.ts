/**
 * Every place the app shows what a model wrote (DESIGN §13i). Most of it is drawn through `MathText`, `InlineText` or
 * `FormulaText`, so that is where a plugin's part is put in: `OUTPUT_PLACES` says, by file, what fits there, and
 * `pluginPlaces.test.ts` fails when a file draws through them and isn't here. A sentence set as plain text can't be found
 * that way: those known today are in `PLAIN_PLACES`, which PG3b empties by drawing them through `InlineText`.
 *
 * - `block`: a figure of the plugin's own may stand between two paragraphs.
 * - `line`: a heading, a choice, a name: a plugin may mark words in it (a move that is played on the board when pressed).
 * - `none`: what is shown is the learner's own, or a tool of the app's.
 */
export type OutputPlace = "block" | "line" | "none";

export const OUTPUT_PLACES: Readonly<Record<string, OutputPlace>> = {
  // Lessons
  "session/LessonView.tsx": "block",
  "session/guidedStep.tsx": "block",
  "session/checkParts.tsx": "block",
  "session/CheckQuestion.tsx": "block",
  "session/learnStep.tsx": "line",
  "session/objectiveResults.tsx": "line",
  "PastLesson.tsx": "block",
  "Session.tsx": "line",
  "CheckUnderstanding.tsx": "block",
  "TeachBack.tsx": "block",
  "Explanations.tsx": "block",
  // Practice, reviews and results
  "practice/ItemCard.tsx": "block",
  "practice/itemCardParts.tsx": "block",
  "practice/answerInput.tsx": "block",
  "practice/ChronologyInput.tsx": "block",
  "practice/Mistakes.tsx": "line",
  "practice/ScoreWorking.tsx": "line",
  "Practice.tsx": "line",
  "Reviews.tsx": "block",
  "WorkedAnswer.tsx": "block",
  "ReportProblem.tsx": "block",
  "reportCard/ReportCardDialog.tsx": "line",
  "Connections.tsx": "block",
  // Tutors
  "TutorDrawer.tsx": "block",
  "GoalTutor.tsx": "block",
  "Advisor.tsx": "block",
  "EarlierConversations.tsx": "line",
  "CalendarClassDialog.tsx": "line",
  "SpaceTutor.tsx": "block",
  "HomeworkTutor.tsx": "block",
  "TutorArtworks.tsx": "line",
  // Homework and research
  "Homework.tsx": "block",
  "HomeworkGrade.tsx": "block",
  "SpaceSummary.tsx": "block",
  // Roadmaps and goals
  "PlanBuilder.tsx": "line",
  "RaiseTarget.tsx": "line",
  "goalForm/level.tsx": "line",
  "Home.tsx": "line",
  // The phone
  "phone/question.tsx": "block",
  "phone/choice.tsx": "block",
  "phone/order.tsx": "block",
  "phone/written.tsx": "block",
  "phone/Result.tsx": "block",
  "phone/tutor.tsx": "block",
  // The graph tool, and the learner's own notes
  "Graph.tsx": "none",
  "GraphFigure.tsx": "none",
  "GraphSliders.tsx": "none",
  "GraphTable.tsx": "none",
  "Notebooks.tsx": "none",
  "NoteEditor.tsx": "none",
  "HighlightNote.tsx": "none",
};

/** Sentences of a model's that are set as plain text, where no plugin can mark a word yet: the file, and what it shows. */
export const PLAIN_PLACES: Readonly<Record<string, readonly string[]>> = {
  "Explanations.tsx": ["g.gap"],
  "Library.tsx": ["a.feedback", "s.note"],
  "PlanBuilder.tsx": ["draft.summary", "draft.capstone.description"],
  "RaiseTarget.tsx": ["ext.summary", "ext.capstone.description", "suggestion.summary", "b.reason"],
  "SpaceGoals.tsx": ["g.why"],
  "SpaceTutor.tsx": ["made.summary"],
  "Standing.tsx": ["fact.text"],
  "SuggestedGoals.tsx": ["g.why"],
  "TeachBack.tsx": ["result.feedback", "g.gap"],
  "Versions.tsx": ["v.summary"],
  "goalHome/CoverOffer.tsx": ["f.tutor.why"],
  "practice/itemCardParts.tsx": ["last.feedback"],
  "session/LessonVersions.tsx": ["change.summary", "v.summary"],
};
