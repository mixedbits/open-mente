import type { PracticeItem } from "../api.ts";

export const TYPE_HINT: Record<PracticeItem["type"], string> = {
  numeric: "A number: 3/4, 2^3, sqrt(2), pi/2",
  expression: "A formula: use ^ for powers, * or a space for multiplication, sqrt(), sin(), e^x",
  code: "Python. Run against the problem's tests when you check.",
  quantity: "A number and a unit: 9.8 m/s^2, 2.0 kJ/mol, 0.25 M",
  choice: "",
  equation: "",
  short: "A few sentences in your own words",
  chronology: "",
  essay: "Write your answer here",
  revise: "",
  identify: "",
  analysis: "What do you see, and what does it do?",
  task: "",
  figure: "",
};

/** Answers a model grades (the rest are checked by code, at no cost). */
export const MODEL_GRADED = new Set<PracticeItem["type"]>(["short", "essay", "revise", "analysis", "task"]);

/** Answers checked by code from one line (a number, a formula, a quantity): in math and science, the check-in's box for the working sits above that line (PW1). */
export const ANSWER_LINE = new Set<PracticeItem["type"]>(["numeric", "expression", "quantity"]);

/**
 * In an open checkpoint or starting-point check (CQ2), an answer given can be changed until the check is finished;
 * how it did stays hidden until then. A standing exam takes one answer each.
 */
export function answerChangeable(item: PracticeItem): boolean {
  return !!item.exam && !item.standingExam;
}
