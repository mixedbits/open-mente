/** "What should this session focus on?": optional words from the learner that shape the lesson and practice (H1). */
export function FocusBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="field focus-box">
      <span>What should this lesson focus on? <em>optional</em></span>
      <textarea rows={2} value={value} maxLength={1000} placeholder="e.g. constrained optimization; I know single-variable calculus; use NumPy" onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
