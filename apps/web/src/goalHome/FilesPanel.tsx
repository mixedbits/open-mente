import { useState } from "react";
import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";

/** The goal's folder of readable files: whether its path was copied, and what went wrong showing it. */
export function useGoalFiles(goal: GoalSummary["goal"]) {
  const [copied, setCopied] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);

  async function reveal() {
    setRevealError(null);
    try {
      await api.revealGoal(goal.slug);
    } catch (e) {
      setRevealError((e as Error).message);
    }
  }
  return { copied, setCopied, revealError, reveal };
}

export function FilesPanel({ summary, files }: { summary: GoalSummary; files: ReturnType<typeof useGoalFiles> }) {
  const { workspaceDisplay } = summary;
  const { copied, setCopied, revealError, reveal } = files;
  return (
    <div className="panel">
      <div>
        <h2>Your files</h2>
        <p className="muted">The goal, your plan, your progress and a daily journal, kept as plain text you can read anytime.</p>
      </div>
      <div className="path">
        <code title={workspaceDisplay}>{workspaceDisplay}</code>
        <button type="button" className="btn secondary small" onClick={() => void reveal()}>Show folder</button>
        <button
          type="button"
          className="btn ghost small"
          onClick={() => void navigator.clipboard.writeText(summary.workspace).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy path"}
        </button>
      </div>
      {revealError && <p className="error-text">{revealError}</p>}
    </div>
  );
}
