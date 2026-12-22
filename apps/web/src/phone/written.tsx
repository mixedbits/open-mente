import { MathText } from "../MathText.tsx";
import { answering, draftLabel, gradingCost, gradingLabel } from "./answering.tsx";
import { readFromPhoto, readPhotoRow, submitPhotoRow, takePhotoRow } from "./photoRows.tsx";
import type { Draft, Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** What the send button says: a draft sent before and now emptied is taken back. */
function sendLabel(q: Question, busy: string | null, draft: Draft | undefined, value: string): string {
  const grading = gradingLabel(q, busy);
  if (grading) return grading;
  if (draft && !value.trim()) return "Take it back";
  return draftLabel(draft, "Send to my computer");
}

/** Whether there is nothing to send: an answer to grade needs words; a draft needs a change, or one to take back. */
function nothingToSend(q: Question, draft: Draft | undefined, value: string, same: boolean): boolean {
  if (q.gradable) return !value.trim();
  return same || (!value.trim() && !draft);
}

/** What was read from the photo, as its maths reads: shown only where there is maths to show. */
function readPreview(q: Question, phone: PhoneState, value: string) {
  if (!(phone.readFrom.has(q.key) && value.includes("$"))) return null;
  return (
    <div className="phone-read-preview">
      <span className="hint">As it reads:</span>
      <MathText text={value} />
    </div>
  );
}

/** An answer in words, typed or read from a photo of handwritten work. */
export function writtenAnswer(q: Question, phone: PhoneState) {
  const { busy, readFrom, setTexts, answer } = phone;
  const { draft, value, same } = answering(q, phone);
  let label = "Your answer";
  if (phone.homework) label = "Your working";
  if (q.worked) label = "Your working and answer";
  return (
    <>
      {/* As on the computer: the photo and its reading above the box; Submit, then the grade, below it. */}
      {takePhotoRow(q, phone)}
      {submitPhotoRow(q, phone)}
      {readPhotoRow(q, phone)}
      {readFromPhoto(q, phone)}
      <textarea rows={readFrom.has(q.key) ? 8 : 4} value={value} maxLength={6000} placeholder={label} aria-label={label} onChange={(e) => setTexts((t) => ({ ...t, [q.key]: e.target.value }))} />
      {readPreview(q, phone, value)}
      <div className="phone-send">
        <button type="button" className="btn" disabled={busy !== null || nothingToSend(q, draft, value, same)} onClick={() => void answer(q)}>
          {sendLabel(q, busy, draft, value)}
        </button>
        {gradingCost(q, phone)}
        {same && <span className="hint" role="status">On your computer ✓</span>}
      </div>
    </>
  );
}
