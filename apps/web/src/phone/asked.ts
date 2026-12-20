/** The question the computer asked to be answered on the phone (PH12): where its card is, and scrolling to it. */

/** Where a question's card is on the page, to scroll to (PH12). */
export const questionId = (key: string) => `q-${key}`;

/** Someone is typing in another question's box: the page isn't scrolled out from under them. */
export function typingElsewhere(key: string): boolean {
  const el = document.activeElement;
  // A box, or the formula editor.
  const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && (el.isContentEditable || el.tagName === "MATH-FIELD"));
  if (!typing) return false;
  return el.closest("article")?.id !== questionId(key);
}

/** Bring a question's card into view. */
export function scrollToQuestion(key: string): void {
  document.getElementById(questionId(key))?.scrollIntoView({ behavior: "smooth", block: "start" });
}
