import { useEffect, useState } from "react";
import { CostHint } from "../CostEstimate.tsx";
import { MathText } from "../MathText.tsx";
import type { PhoneState } from "./usePhone.ts";

/**
 * A photo of their work, shown to the lesson's tutor with a question (PT1): asked as in the tutor on the computer, which
 * shows the reply as it is written; here once it is. Only where the tutor's model can see pictures.
 */
export function TutorCard({ phone }: { phone: PhoneState }) {
  const { canAskTutor, tutorCost, tutorGraded, tutorAsked, askTutor, busy } = phone;
  const [file, setFile] = useState<File | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [graded, setGraded] = useState(false);
  // The photo chosen, shown before it is sent.
  useEffect(() => {
    if (!file) return setShot(null);
    const url = URL.createObjectURL(file);
    setShot(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (!canAskTutor) return null;
  const asking = busy === "tutor";
  async function send() {
    if (!file) return;
    // Cleared once answered; otherwise kept, to ask again.
    if (!(await askTutor(file, question, tutorGraded && graded))) return;
    setFile(null);
    setQuestion("");
  }
  return (
    <section>
      <h2>Ask your tutor</h2>
      <div className="phone-question phone-tutor">
        <p className="hint">Take a photo of your work and ask about it. Your tutor answers here and {tutorGraded ? "in the lesson" : "beside this page"} on your computer.</p>
        <label className={`btn secondary ${busy !== null ? "disabled" : ""}`}>
          {file ? "Take the photo again" : "Take a photo of my work"}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            disabled={busy !== null}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </label>
        {shot && <img className="phone-tutor-shot" src={shot} alt="Your work, to send" />}
        {file && (
          <>
            <label className="field">
              <span>Your question</span>
              <textarea rows={2} value={question} disabled={asking} placeholder="Is this right? Where did I go wrong?" onChange={(e) => setQuestion(e.target.value)} />
            </label>
            {tutorGraded && (
            <label className="check">
              <input type="checkbox" checked={graded} disabled={asking} onChange={(e) => setGraded(e.target.checked)} />
              <span>This is for graded work: the tutor gives feedback and guiding questions, never the answer</span>
            </label>
            )}
            <div className="phone-send">
              <button type="button" className="btn" disabled={busy !== null} onClick={() => void send()}>
                {asking ? "Your tutor is answering…" : "Ask my tutor"}
              </button>
              {tutorCost && <span><CostHint estimate={tutorCost} /><span className="hint">, more with a drawing</span></span>}
            </div>
          </>
        )}
        {tutorAsked && (
          <div className="phone-tutor-turn" role="status">
            <img className="phone-tutor-shot" src={tutorAsked.shot} alt="The photo you asked about" />
            {tutorAsked.question && <p className="phone-tutor-q">{tutorAsked.question}</p>}
            {tutorAsked.reply === null ? <p className="muted thinking">Your tutor is answering…</p> : <MathText text={tutorAsked.reply} />}
          </div>
        )}
      </div>
    </section>
  );
}
