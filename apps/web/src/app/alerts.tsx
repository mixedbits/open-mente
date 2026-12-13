import * as api from "../api.ts";
import type { AppState } from "./state.ts";

/** What is wrong, above the page: the gateway out of reach, the budget nearly or fully spent, a broken settings file, a lesson that couldn't be queued. */
export function alerts(app: AppState) {
  const { loadError, budget, view, setView, setup, studyError, setStudyError } = app;
  return (
    <>
      {loadError && <p className="alert error">Can't reach the OpenMente gateway. Quit the app and open it again.</p>}
      {budget && (budget.state === "warning" || budget.state === "reached") && view !== "usage" && (
        <p className={`alert ${budget.state === "reached" ? "error" : "muted-alert"} budget-alert`} role="status">
          {budget.state === "reached"
            ? `Monthly budget reached (${api.formatUsd(budget.spentUsd)} of $${budget.budgetUsd}). Lessons are no longer prepared ahead of time; anything you start still works.`
            : `You've used ${Math.round((budget.fraction ?? 0) * 100)}% of your $${budget.budgetUsd} monthly budget.`}{" "}
          <button type="button" className="link" onClick={() => setView("usage")}>See usage</button>
        </p>
      )}
      {setup?.configError && (
        <p className="alert error" role="alert">
          Your settings file has a problem, so OpenMente is using defaults: {setup.configError}
        </p>
      )}
      {studyError && (
        <p className="alert error" role="alert">
          {studyError}{" "}
          <button type="button" className="link" onClick={() => setStudyError(null)}>Dismiss</button>
        </p>
      )}
    </>
  );
}
