import { CostHint } from "../CostEstimate.tsx";
import type { Draft, Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** What is in a question's answer box, what was last sent of it, and whether the two are the same. */
export function answering(q: Question, phone: PhoneState) {
  const draft = phone.sent.get(q.key);
  const value = phone.texts[q.key] ?? "";
  const same = !!draft && draft.text === value;
  return { draft, value, same };
}

/**
 * What the send button says while this question is on its way, or where Submit grades it at once.
 * Nothing where what is sent is a draft for the computer: each kind of answer words that itself.
 */
export function gradingLabel(q: Question, busy: string | null): string | null {
  if (busy === q.key) {
    if (q.gradable) return "Grading…";
    return "Sending…";
  }
  if (q.gradable) {
    if (q.result) return "Submit again";
    return "Submit";
  }
  return null;
}

/** What the send button says for a draft: `first` until one is on the computer. */
export function draftLabel(draft: Draft | undefined, first: string): string {
  if (draft) return "Send again";
  return first;
}

/** What Submit costs, shown beside it where a model grades the answer. */
export function gradingCost(q: Question, phone: PhoneState) {
  const { cost } = phone;
  return q.gradable && q.byModel && cost && <CostHint estimate={cost} />;
}
