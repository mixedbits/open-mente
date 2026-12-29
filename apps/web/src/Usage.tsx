import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { BudgetStatus, ModelPrice, UsageGroup, UsageRange, UsageReport } from "./api.ts";
import { formatTokens, formatUsd } from "./api.ts";
import { costText, useActionEstimates } from "./CostEstimate.tsx";
import { FEATURE_LABEL } from "./FeatureUsage.tsx";

const RANGES: { range: UsageRange; label: string }[] = [
  { range: "week", label: "This week" },
  { range: "month", label: "This month" },
  { range: "30d", label: "Last 30 days" },
  { range: "all", label: "All time" },
];

const ROLE_LABEL: Record<string, string> = { planner: "Planner", tutor: "Tutor", grader: "Grader", drill: "Drills" };
const PURPOSE_LABEL: Record<string, string> = {
  plan: "Building roadmaps",
  lesson: "Writing explanations",
  practice: "Making practice",
  grade: "Grading answers",
  diagnose: "Finding mistakes",
  answer_check: "Double-checking answers",
  proofs: "Double-checking lesson answers",
  integrity: "Checking help on graded work",
  standing: "Fields and standing",
  transcript: "Tutor's transcript",
  sources: "Suggesting resources",
  goals: "Recommending goals",
  handwriting: "Reading handwriting",
  assignment_page: "Reading an assignment's pages",
  checks: "Writing more check questions",
  figures: "Fixing lesson figures",
  figure_retry: "Fixing the tutor's figures",
  figure_look: "Checking the tutor's figures",
  copy_changes: "Changing research copies",
  tutor_sources: "Finding a tutor answer's sources",
  goal_fields: "Sorting goals into fields",
  course_fill: "Filling in a course from a CSV",
  lesson_guided: "Setting up a lesson guided by its reading",
  space_document: "Writing research documents",
  tutor: "Tutor questions",
  test: "Model tests",
};
const SOURCE_LABEL: Record<string, string> = { builtin: "list price", openrouter: "OpenRouter, live", custom: "your price", local: "on this computer" };

type Costed = { costUsd: number; unpricedCalls: number; calls: number };

function allUnpriced(g: Costed): boolean {
  return g.calls > 0 && g.unpricedCalls === g.calls;
}

/** What the priced calls cost. A "+" marks a sum that leaves out calls to a model with no price set. */
export function cost(g: Costed): string {
  if (allUnpriced(g)) return "price unknown";
  if (g.unpricedCalls > 0) return `${formatUsd(g.costUsd)}+`;
  return formatUsd(g.costUsd);
}

/** The hover beside a cost: which calls it leaves out, and how to count them. Null when it leaves out none. */
export function unpricedNote(g: Costed): string | null {
  if (g.unpricedCalls === 0) return null;
  const calls = g.unpricedCalls === 1 ? "1 call" : `${g.unpricedCalls} calls`;
  // A price applies to new calls only (the Prices panel says so): the note never promises to count these.
  if (allUnpriced(g)) return `No price set for the model behind ${g.unpricedCalls === 1 ? "this call" : `these ${calls}`}. Set one under Prices below to count calls from now on.`;
  return `Plus ${calls} to a model with no price set. Set its price under Prices below to count calls from now on.`;
}

function dayTitle(d: Costed & { key: string; tokens: number }): string {
  const line = `${d.key}: ${formatTokens(d.tokens)} tokens, ${cost(d)}`;
  const note = unpricedNote(d);
  return note ? `${line}. ${note}` : line;
}

function Breakdown({ title, groups, label }: { title: string; groups: UsageGroup[]; label: (g: UsageGroup) => string }) {
  if (groups.length === 0) return null;
  const max = Math.max(...groups.map((g) => g.costUsd || 0), 0);
  const maxTokens = Math.max(...groups.map((g) => g.tokens), 1);
  return (
    <div className="panel usage-breakdown">
      <h2>{title}</h2>
      <table className="usage-table">
        <tbody>
          {groups.map((g) => {
            // Bars follow cost when there is any; otherwise tokens (local models).
            const share = max > 0 ? (g.costUsd || 0) / max : g.tokens / maxTokens;
            return (
              <tr key={g.key || "none"}>
                <th scope="row">
                  <span className="usage-name">{label(g)}</span>
                  <span className="usage-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, share * 100)}%` }} /></span>
                </th>
                <td className="num">{formatTokens(g.tokens)} tokens</td>
                <td className="num strong" title={unpricedNote(g) ?? undefined}>{cost(g)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Daily({ days }: { days: UsageGroup[] }) {
  if (days.length < 2) return null;
  const byCost = days.some((d) => d.costUsd > 0);
  const value = (d: UsageGroup) => (byCost ? d.costUsd : d.tokens);
  const max = Math.max(...days.map(value), byCost ? 0.0001 : 1);
  return (
    <div className="panel">
      <h2>By day</h2>
      <div className="usage-days" role="list">
        {days.map((d) => (
          <div key={d.key} className="usage-day" role="listitem" title={dayTitle(d)}>
            <span className="bar" style={{ height: `${Math.max(3, (value(d) / max) * 100)}%` }} />
            <span className="day-label">{new Date(d.key + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
          </div>
        ))}
      </div>
      <p className="hint">{byCost ? "Cost per day." : "Tokens per day."} Hover a day for details.</p>
    </div>
  );
}

function PriceRow({ m, onSaved }: { m: ModelPrice; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(String(m.price?.input ?? ""));
  const [output, setOutput] = useState(String(m.price?.output ?? ""));
  const [error, setError] = useState<string | null>(null);
  const local = m.price?.source === "local";

  async function save(price: { input: number; output: number } | null) {
    setError(null);
    try {
      await api.setPrice(m.ref, price);
      setEditing(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const valid = input.trim() !== "" && output.trim() !== "" && Number(input) >= 0 && Number(output) >= 0;
  return (
    <tr>
      <th scope="row">
        <code>{m.ref}</code>
        {m.inUse && <span className="tag">in use</span>}
        {error && <div className="error-text">{error}</div>}
      </th>
      {editing ? (
        <>
          <td className="num">
            <label className="price-input">in $<input type="number" min="0" step="0.01" value={input} onChange={(e) => setInput(e.target.value)} aria-label={`Input price for ${m.ref}`} /></label>
          </td>
          <td className="num">
            <label className="price-input">out $<input type="number" min="0" step="0.01" value={output} onChange={(e) => setOutput(e.target.value)} aria-label={`Output price for ${m.ref}`} /></label>
          </td>
          <td className="row-actions">
            <button type="button" className="btn small" disabled={!valid} onClick={() => void save({ input: Number(input), output: Number(output) })}>Save</button>
            <button type="button" className="btn ghost small" onClick={() => setEditing(false)}>Cancel</button>
          </td>
        </>
      ) : (
        <>
          <td className="num">{m.price ? `$${m.price.input} in` : "—"}</td>
          <td className="num">{m.price ? `$${m.price.output} out` : "—"}</td>
          <td className="row-actions">
            <span className="hint">{m.price ? SOURCE_LABEL[m.price.source] : "no price yet"}</span>
            {!local && <button type="button" className="btn ghost small" onClick={() => setEditing(true)}>{m.price ? "Edit" : "Set price"}</button>}
            {m.price?.source === "custom" && <button type="button" className="btn ghost small" onClick={() => void save(null)}>Reset</button>}
          </td>
        </>
      )}
    </tr>
  );
}

/** The prepare-ahead window (BA1): off, the next class (as before), 3 days or a week, with about what it costs. */
function PrepareWindowChoice({ status, busy, onSave }: { status: BudgetStatus; busy: boolean; onSave: (w: BudgetStatus["prepareWindow"]) => void }) {
  const actions = useActionEstimates();
  const one = actions?.session ?? null;
  return (
    <div className="prepare-window">
      <label className="field">
        <span>Prepare lessons ahead of time</span>
        <select value={status.prepareWindow} disabled={busy} onChange={(e) => onSave(e.target.value as BudgetStatus["prepareWindow"])}>
          <option value="off">Off — lessons are made when you start them</option>
          <option value="next">The next class — within a day of a study time, as before</option>
          <option value="3d">3 days — suggested</option>
          <option value="week">A week</option>
        </select>
      </label>
      <p className="hint">
        Longer windows add to today’s preparing, within your monthly budget, and run by themselves while the app is open.{one ? ` A lesson built ahead costs about ${costText(one)}.` : ""}
      </p>
    </div>
  );
}

/** Monthly budget and the prepare-ahead setting (DESIGN §13.4, D21). */
function BudgetPanel({ onChanged }: { onChanged?: (b: BudgetStatus) => void }) {
  const [status, setStatus] = useState<BudgetStatus | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = (b: BudgetStatus) => {
    setStatus(b);
    setAmount(b.budgetUsd === null ? "" : String(b.budgetUsd));
    onChanged?.(b);
  };
  useEffect(() => {
    api.getBudget().then(apply).catch((e: Error) => setError(e.message));
  }, []);

  async function save(s: Parameters<typeof api.saveUsageSettings>[0]) {
    setBusy(true);
    setError(null);
    try {
      apply(await api.saveUsageSettings(s));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!status) return error ? <p className="alert error">{error}</p> : null;
  const value = amount.trim() === "" ? null : Number(amount);
  const changed = value !== status.budgetUsd && (value === null || (Number.isFinite(value) && value >= 0));
  const pct = status.fraction === null ? 0 : Math.min(1, status.fraction);
  return (
    <div className="panel budget">
      <h2>Monthly budget</h2>
      <p className="hint">
        When this month's spending reaches the budget, OpenMente stops preparing lessons ahead of time. Anything you start yourself keeps working. You get a warning at 80%.
      </p>
      <div className="budget-row">
        <label className="price-input">
          $
          <input type="number" min="0" step="1" placeholder="No limit" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Monthly budget in US dollars" />
          a month
        </label>
        <button type="button" className="btn small" disabled={!changed || busy} onClick={() => void save({ monthlyBudgetUsd: value })}>
          {value === null && status.budgetUsd !== null ? "Remove budget" : "Save"}
        </button>
      </div>
      {status.budgetUsd !== null && (
        <div className={`budget-meter ${status.state}`}>
          <div className="bar" aria-hidden="true"><span style={{ width: `${Math.max(1, pct * 100)}%` }} /></div>
          <span className="hint">
            {formatUsd(status.spentUsd)} of ${status.budgetUsd} used this month
            {status.state === "reached" ? " — budget reached: lessons are no longer prepared ahead." : status.state === "warning" ? " — getting close." : "."}
          </span>
        </div>
      )}
      <PrepareWindowChoice status={status} busy={busy} onSave={(prepareWindow) => void save({ prepareWindow })} />
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

/** Settings → Usage: what learning has cost, by goal, job and model (DESIGN §13). */
export function Usage({ onDone, onBudgetChanged }: { onDone: () => void; onBudgetChanged?: (b: BudgetStatus) => void }) {
  const [range, setRange] = useState<UsageRange>("month");
  const [report, setReport] = useState<UsageReport | null>(null);
  const [prices, setPrices] = useState<{ builtinAsOf: string; models: ModelPrice[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPrices = () => api.getPrices().then(setPrices).catch((e: Error) => setError(e.message));
  useEffect(() => {
    setReport(null);
    api.getUsage(range).then(setReport).catch((e: Error) => setError(e.message));
  }, [range]);
  useEffect(() => void loadPrices(), []);

  const t = report?.totals;
  const empty = t && t.calls === 0;
  return (
    <section className="page usage">
      <div className="page-head">
        <h1>Usage</h1>
        <p className="lede">What your models have done for you, and what it cost. Models on this computer are free; their tokens are shown so you can compare.</p>
      </div>

      <div className="segmented" role="tablist" aria-label="Time range">
        {RANGES.map((r) => (
          <button key={r.range} type="button" role="tab" aria-selected={range === r.range} className={range === r.range ? "active" : ""} onClick={() => setRange(r.range)}>
            {r.label}
          </button>
        ))}
      </div>

      {error && <p className="alert error" role="alert">{error}</p>}
      {!report && !error && <p className="muted thinking">Adding it up</p>}

      {t && (
        <div className="stats">
          <div className="stat">
            <strong>{t.unpricedCalls === t.calls && t.calls > 0 ? "—" : formatUsd(t.costUsd)}</strong>
            <span>Cost{t.unpricedCalls > 0 ? ` (${t.unpricedCalls} call${t.unpricedCalls === 1 ? "" : "s"} without a price)` : ""}</span>
          </div>
          <div className="stat">
            <strong>{formatTokens(t.tokens)}</strong>
            <span>Tokens ({formatTokens(t.input + t.cacheRead + t.cacheWrite)} in · {formatTokens(t.output)} out)</span>
          </div>
          <div className="stat">
            <strong>{t.calls}</strong>
            <span>Model calls</span>
          </div>
        </div>
      )}

      {empty && <p className="muted">No model calls in this period yet.</p>}

      <BudgetPanel {...(onBudgetChanged ? { onChanged: onBudgetChanged } : {})} />

      {report && !empty && (
        <>
          <Daily days={report.byDay} />
          <Breakdown title="By goal" groups={report.byGoal} label={(g) => g.label || (g.key ? "Deleted goal" : "Not tied to a goal")} />
          {/* The budget is shared; with more than one learner, whose spending it was. */}
          {report.byLearner.length > 1 && <Breakdown title="By learner" groups={report.byLearner} label={(g) => g.label || "Before anyone was set up"} />}
          <Breakdown title="By job" groups={report.byPurpose} label={(g) => PURPOSE_LABEL[g.key] ?? (g.key || "Other")} />
          {report.byFeature.some((g) => g.key) && (
            <Breakdown title="By feature" groups={report.byFeature} label={(g) => FEATURE_LABEL[g.key] ?? (g.key || "Core learning: roadmaps, lessons, practice")} />
          )}
          <Breakdown title="By model" groups={report.byModel} label={(g) => g.key} />
          <Breakdown title="By role" groups={report.byRole} label={(g) => ROLE_LABEL[g.key] ?? (g.key || "Main model")} />

          <details className="panel">
            <summary>Recent model calls</summary>
            <table className="usage-table calls">
              <thead>
                <tr><th>When</th><th>Job</th><th>Model</th><th className="num">Tokens</th><th className="num">Cost</th></tr>
              </thead>
              <tbody>
                {report.recent.map((c, i) => (
                  <tr key={i}>
                    <td>{new Date(c.ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                    <td>
                      {PURPOSE_LABEL[c.purpose ?? ""] ?? c.purpose ?? "—"}
                      {c.background && <span className="tag">prepared ahead</span>}
                      {c.status !== "ok" && <span className="tag warn">{c.status === "error" ? "failed" : "canceled"}</span>}
                      {c.fallback && <span className="tag">fallback</span>}
                    </td>
                    <td><code>{c.model}</code></td>
                    <td className="num">{formatTokens(c.input + c.output + c.cacheRead)}</td>
                    <td className="num">{c.costUsd === null ? "?" : formatUsd(c.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}

      <div className="panel">
        <h2>Prices</h2>
        <p className="hint">
          US dollars per million tokens. List prices were checked on {prices?.builtinAsOf ?? "…"}; OpenRouter prices are read live. Set your own if you have a different rate. A
          price change applies to new calls only.
        </p>
        {prices && (
          <table className="usage-table prices">
            <tbody>
              {prices.models.map((m) => <PriceRow key={`${m.ref}:${m.price?.source}:${m.price?.input}:${m.price?.output}`} m={m} onSaved={() => void loadPrices()} />)}
            </tbody>
          </table>
        )}
      </div>

      <div className="actions">
        <button type="button" className="btn ghost" onClick={onDone}>Done</button>
      </div>
    </section>
  );
}
