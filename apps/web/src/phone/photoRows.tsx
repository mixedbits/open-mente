import { CostHint } from "../CostEstimate.tsx";
import type { Question } from "./types.ts";
import type { PhoneState } from "./usePhone.ts";

/** Take a photo of the work, take it again, or take it back. */
export function takePhotoRow(q: Question, phone: PhoneState) {
  const { busy, photos, canRead, photo } = phone;
  // Only when a model here can see it, to read it or grade it (PH9): otherwise a photo would go nowhere.
  if (!(canRead || q.photo || photos.has(q.key))) return null;
  return (
    <div className="phone-send">
      {/* The phone's own camera, through the browser: nothing to install. */}
      <label className={`btn secondary ${busy !== null ? "disabled" : ""}`}>
        {photos.has(q.key) ? "Take the photo again" : "Take a photo of my work"}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          disabled={busy !== null}
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (file) void photo(q, file);
          }}
        />
      </label>
      {photos.has(q.key) && (
        <>
          <span className="hint" role="status">Photo on your computer ✓</span>
          <button type="button" className="link" disabled={busy !== null} onClick={() => void photo(q, null)}>Take it back</button>
        </>
      )}
    </div>
  );
}

/** What the button that submits the photo says. */
function submitPhotoLabel(q: Question, busy: string | null): string {
  if (busy === q.key) return "Grading…";
  if (q.result) return "Submit the photo again";
  return "Submit the photo";
}

/** Submitted as it is (PH9): graded from the picture in one call, when the grader can see it. Once read into the box, the box is what is submitted. */
export function submitPhotoRow(q: Question, phone: PhoneState) {
  const { busy, photos, readFrom, canRead, photoCost, submitPhoto } = phone;
  if (!(photos.has(q.key) && q.photo && q.gradable && !readFrom.has(q.key))) return null;
  return (
    <div className="phone-send">
      <button type="button" className="btn" disabled={busy !== null} onClick={() => void submitPhoto(q)}>
        {submitPhotoLabel(q, busy)}
      </button>
      {photoCost && <CostHint estimate={photoCost} />}
      <span className="hint phone-option-hint">Graded as it is: your grader's model reads it and grades it in one step.{canRead ? " Or read it into the box first, to check it." : ""}</span>
    </div>
  );
}

/** What the button that reads the photo says. */
function readPhotoLabel(q: Question, phone: PhoneState): string {
  if (phone.busy === q.key) return "Reading…";
  if (phone.readFrom.has(q.key)) return "Read it again";
  return "Read my work";
}

/** Read the photo into the answer box, where a model here can read one. */
export function readPhotoRow(q: Question, phone: PhoneState) {
  const { busy, photos, readFrom, canRead, readCost, readPhoto } = phone;
  if (!(photos.has(q.key) && canRead)) return null;
  return (
    <div className="phone-send">
      <button type="button" className="btn secondary" disabled={busy !== null} onClick={() => void readPhoto(q)}>
        {readPhotoLabel(q, phone)}
      </button>
      {readCost && <span className="phone-read-cost"><CostHint estimate={readCost} /></span>}
      {!readFrom.has(q.key) && <span className="hint phone-option-hint">Your tutor's model copies it into the answer box, mistakes included, for you to check. It replaces what is in the box.</span>}
    </div>
  );
}

/** The photo beside what was read from it, to check one against the other. */
export function readFromPhoto(q: Question, phone: PhoneState) {
  const { readFrom, shots } = phone;
  if (!readFrom.has(q.key)) return null;
  return (
    <div className="phone-read" role="status">
      {shots[q.key] && <img src={shots[q.key]} alt="Your handwritten work" />}
      <p className="hint">Read from your photo. Correct anything it got wrong, then {q.gradable ? "submit" : "send it to your computer"}.</p>
    </div>
  );
}
