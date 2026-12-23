import type { GoalInput, GoalKind } from "../api.ts";

export const KINDS: { value: GoalKind; label: string; hint: string }[] = [
  { value: "competence", label: "Get good at something", hint: "Build real competence, at your own pace" },
  { value: "course", label: "Pass a course", hint: "A class with a syllabus and exam dates" },
  { value: "exam", label: "Pass an exam", hint: "A certification, entrance or AP exam" },
  { value: "skill", label: "Practice a skill", hint: "Get better with feedback, like writing essays" },
  { value: "maintenance", label: "Keep a skill fresh", hint: "Stop something you know from fading" },
];

export const STARTS: { value: NonNullable<GoalInput["selfEstimate"]> | null; label: string }[] = [
  { value: null, label: "Not sure" },
  { value: "new", label: "New to it" },
  { value: "some", label: "Some exposure" },
  { value: "rusty", label: "Rusty" },
  { value: "comfortable", label: "Comfortable with basics" },
];

export const TARGETS: { value: GoalInput["targetLevel"]; label: string; hint: string }[] = [
  { value: "familiar", label: "Familiar", hint: "Follow explanations and recognize the key ideas" },
  { value: "working", label: "Working", hint: "Handle standard questions and tasks" },
  { value: "proficient", label: "Proficient", hint: "Apply it to situations you haven't seen" },
  { value: "expert", label: "Expert", hint: "Teach it and go beyond the standard material" },
];

/** Goals to start from for who doesn't know what to ask for: each fits its kind, and says enough to plan from. */
export const EXAMPLES: Record<GoalKind, string[]> = {
  competence: ["Understand derivatives and the chain rule", "Learn the basics of Python", "Understand how the French Revolution began", "Play better chess openings"],
  course: ["Pass Calculus I", "Pass Intro to Psychology"],
  exam: ["Pass the AP Biology exam", "Pass the US citizenship test"],
  skill: ["Write clearer emails at work", "Speak up in meetings"],
  maintenance: ["Keep my algebra sharp", "Keep my Spanish grammar fresh"],
};

export const PLACEHOLDER: Record<GoalKind, string> = {
  competence: "Become competent at linear algebra",
  course: "Pass Intro to Art History (ARTH 101)",
  exam: "Pass the AP Calculus BC exam",
  skill: "Write clearer argumentative essays",
  maintenance: "Keep my statistics sharp",
};
