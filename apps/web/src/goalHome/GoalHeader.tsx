import type { GoalSummary } from "../api.ts";
import { levelLabel } from "../RaiseTarget.tsx";

const KIND: Record<GoalSummary["goal"]["kind"], string> = {
  competence: "Competence",
  course: "Course",
  exam: "Exam",
  skill: "Skill practice",
  maintenance: "Maintenance",
};

/** "2027-05-14" → "May 14, 2027" (date-only, so format in UTC to avoid day shifts). */
const formatDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });

type OpenGoal = (slug: string) => void;

function HeadActions({ summary, onEdit, openRedo }: { summary: GoalSummary; onEdit: () => void; openRedo: () => Promise<void> }) {
  const { goal, concepts } = summary;
  return (
    <span className="row-end">
      {!summary.canRebuild && concepts.length > 0 && (
        <button type="button" className="btn ghost small icon-btn" aria-label="Start the roadmap over…" title="Start the roadmap over…" onClick={() => void openRedo()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
        </button>
      )}
      {/* A space's depth can be raised from here: the same review as raising any goal's target, planned from the material (RS3b). */}
      {/* Only once the path is started: before that, Edit goal changes the plan itself instead of adding to it. */}
      {goal.space && concepts.length > 0 && !summary.canRebuild && goal.targetLevel !== "expert" && (
        <button type="button" className="btn secondary small" onClick={onEdit} title={`You're at ${levelLabel(goal, goal.targetLevel)}`}>Go deeper</button>
      )}
      <button type="button" className="btn ghost small" onClick={onEdit}>Edit goal</button>
    </span>
  );
}

/** The course document the goal was built with (D97). */
function DocumentLine({ summary }: { summary: GoalSummary }) {
  if (!summary.document) return null;
  return (
    <p className="hint covers-line">
      Built from your document <strong>{summary.document.title}</strong>: {summary.document.pages} {summary.document.pages === 1 ? "page" : "pages"}
      {summary.document.figures > 0 ? `, ${summary.document.figures} ${summary.document.figures === 1 ? "figure" : "figures"}` : ""}. Lessons teach from its pages{summary.document.figures > 0 ? " and show its figures" : ""}.
    </p>
  );
}

function CoversLine({ summary, onOpenGoal }: { summary: GoalSummary; onOpenGoal: OpenGoal }) {
  return (
    <p className="hint covers-line">
      Also covers{" "}
      {summary.covers!.map((c, i) => (
        <span key={`${c.goalSlug}|${c.conceptTitle}`}>
          {i > 0 && "; "}"{c.conceptTitle}" in <button type="button" className="link" onClick={() => onOpenGoal(c.goalSlug)}>{c.goalStatement}</button>
        </span>
      ))}
    </p>
  );
}

function Breadcrumb({ ancestors, onOpenGoal }: { ancestors: NonNullable<GoalSummary["ancestors"]>; onOpenGoal: OpenGoal }) {
  return (
    <nav className="breadcrumb" aria-label="Part of">
      {ancestors.map((a) => (
        <span key={a.slug}>
          <button type="button" className="link" onClick={() => onOpenGoal(a.slug)}>{a.statement}</button>
          <span aria-hidden="true"> › </span>
        </span>
      ))}
    </nav>
  );
}

export function GoalHeader({ summary, onEdit, onOpenGoal, openRedo }: { summary: GoalSummary; onEdit: () => void; onOpenGoal: OpenGoal; openRedo: () => Promise<void> }) {
  const { goal } = summary;
  return (
    <div className="page-head">
      <div className="head-row">
        <div className="meta">
          <span className="badge soft">{KIND[goal.kind]}</span>
          <span className="badge muted">{goal.mode === "strict" ? "Strict" : "Relaxed"}</span>
          <span className="badge muted">{goal.weeklyHours} h/week</span>
          {goal.deadline && <span className="badge muted">By {formatDate(goal.deadline)}</span>}
        </div>
        <HeadActions summary={summary} onEdit={onEdit} openRedo={openRedo} />
      </div>
      <DocumentLine summary={summary} />
      {/* This goal is also how topics of other goals are studied (D96). */}
      {(summary.covers?.length ?? 0) > 0 && <CoversLine summary={summary} onOpenGoal={onOpenGoal} />}
      {summary.ancestors && summary.ancestors.length > 0 && <Breadcrumb ancestors={summary.ancestors} onOpenGoal={onOpenGoal} />}
      <h1>{goal.statement}</h1>
      {goal.why && <p className="lede">{goal.why}</p>}
    </div>
  );
}
