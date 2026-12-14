/**
 * The highlighted panel for something being made through the queue while the learner waits on its page (a lesson's
 * practice problems, PM1; a lesson, QL1): what it is, what is happening now, and a bar that keeps moving.
 */
export function BeingMadePanel({ title, now, hint }: { title: string; /** What is happening now. */ now: string; hint: string }) {
  return (
    <div className="panel next working" role="status">
      <div>
        <h2>{title}</h2>
        <p className="practice-making-now">
          <span className="spinner" aria-hidden="true" />
          <span className="thinking">{now}</span>
        </p>
        <div className="progress-running" aria-hidden="true">
          <span />
        </div>
        <p className="hint">{hint}</p>
      </div>
    </div>
  );
}
