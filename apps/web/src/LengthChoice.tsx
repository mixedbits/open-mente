import { useId, useState } from "react";
import * as api from "./api.ts";
import type { LessonLength } from "./api.ts";

const NAMES: Record<LessonLength, string> = { short: "Short", standard: "Standard", long: "Long" };
const ABOUT: Record<LessonLength, string> = {
  short: "The core idea, in 2 or 3 sections with 1 or 2 examples",
  standard: "3 or 4 sections with 2 or 3 examples",
  long: "Every step and special case, in 5 or 6 sections with 3 or 4 examples; it costs more to write",
};

/**
 * How long a concept's lessons are (LL1), where one is about to be built: automatic (by the study hours the roadmap
 * gives it), short, standard or long. Kept for the concept, for the lesson built next and those after: at once, or, with
 * `onPick`, by whoever asked, when the lesson is built. (Give it a key with `chosen` in it, so it follows a change made elsewhere.)
 */
export function LengthChoice({ conceptId, chosen, auto, disabled = false, onChanged, onPick }: { conceptId: string; chosen: LessonLength | null; auto: LessonLength; disabled?: boolean; onChanged?: () => void; onPick?: (length: LessonLength | null) => void }) {
  const labelId = useId();
  const [length, setLength] = useState(chosen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(next: LessonLength | null) {
    const was = length;
    setLength(next);
    if (onPick) return onPick(next);
    setBusy(true);
    setError(null);
    try {
      await api.setLessonLength(conceptId, next);
      onChanged?.();
    } catch (e) {
      setLength(was);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  // In a panel, with room for it: every length in view, and what the one picked means.
  if (onPick) {
    const about = length ? ABOUT[length] : `By the hours the roadmap gives it: ${NAMES[auto].toLowerCase()}. ${ABOUT[auto]}`;
    return (
      <div className="length-choice">
        <div className="prompt-choice-row">
          <span className="hint" id={labelId}>Length:</span>
          <div className="segmented" role="radiogroup" aria-labelledby={labelId}>
            {([null, "short", "standard", "long"] as const).map((l) => (
              <button key={l ?? "auto"} type="button" role="radio" aria-checked={length === l} className={length === l ? "active" : ""} disabled={disabled} onClick={() => void pick(l)}>
                {l ? NAMES[l] : "Automatic"}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">{about}</p>
      </div>
    );
  }
  return (
    <span className="length-choice">
      <label>
        Length{" "}
        <select value={length ?? "auto"} disabled={disabled || busy} title={ABOUT[length ?? auto]} onChange={(e) => void pick(e.target.value === "auto" ? null : (e.target.value as LessonLength))}>
          <option value="auto">Automatic ({NAMES[auto].toLowerCase()})</option>
          {(["short", "standard", "long"] as const).map((l) => (
            <option key={l} value={l}>{NAMES[l]}</option>
          ))}
        </select>
      </label>
      {error && <span className="error-text" role="alert">{error}</span>}
    </span>
  );
}
