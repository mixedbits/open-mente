import { MathText } from "./MathText.tsx";
import { InGradedQuestion } from "./PluginWidget.tsx";

/** The text of a question that counts. A plugin's figure in it is as any other, but never says what the answer is. */
export function GradedQuestion({ text, className }: { text: string; className?: string }) {
  return (
    <InGradedQuestion.Provider value>
      <MathText text={text} {...(className ? { className } : {})} />
    </InGradedQuestion.Provider>
  );
}
