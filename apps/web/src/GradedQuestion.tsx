import { MathText } from "./MathText.tsx";
import { AnswerOnFigure, InGradedQuestion, type FigureAnswer } from "./PluginWidget.tsx";

/**
 * The text of a question that counts. A plugin's figure in it is as any other, but never says what the answer is. With
 * `answer`, the question is a plugin's own, and its figure is where it is answered (CH3b).
 */
export function GradedQuestion({ text, className, answer = null }: { text: string; className?: string; answer?: FigureAnswer | null }) {
  return (
    <InGradedQuestion.Provider value>
      <AnswerOnFigure.Provider value={answer}>
        <MathText text={text} {...(className ? { className } : {})} />
      </AnswerOnFigure.Provider>
    </InGradedQuestion.Provider>
  );
}
