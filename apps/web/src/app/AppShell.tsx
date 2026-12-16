import type { ReactNode } from "react";
import { LuPlus } from "react-icons/lu";
import * as api from "../api.ts";
import type { Goal } from "../api.ts";
import { inSpace } from "../Home.tsx";
import { Brand } from "./Onboarding.tsx";

export interface ShellProps {
  /** Everyone who learns here (D99); the one marked current is who the page shows. */
  learners: api.LearnerRef[];
  onShowLearner: (id: string) => void;
  onAddLearner: () => void;
  /** The profile of the learner shown: name, grade, about them, study times. */
  onEditLearner: () => void;
  goals: Goal[];
  progress: Record<string, number>;
  activeSlug: string | null;
  primary: string | null;
  onOpenGoal: (slug: string) => void;
  onNewGoal: () => void;
  onNewSpace: () => void;
  onModel: () => void;
  onProfile: () => void;
  onUsage: () => void;
  onStanding: () => void;
  onMap: () => void;
  onNotebooks: () => void;
  onQueue: () => void;
  /** The home page (HM1), and whether it is the page shown. */
  onHome: () => void;
  home: boolean;
  /** Lessons in the queue (waiting, being built, ready, or failed), for the count beside its link. */
  queued: number;
  children: ReactNode;
}

type NavRow = { g: Goal & { parentSlug?: string | null }; depth: number };

/** Goals with their sub-goals right under them, each with its depth (H2). */
function nested<G extends { slug: string; parentSlug?: string | null }>(goals: G[]): { g: G; depth: number }[] {
  const slugs = new Set(goals.map((g) => g.slug));
  const out: { g: G; depth: number }[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const g of goals) {
      const p = g.parentSlug && slugs.has(g.parentSlug) ? g.parentSlug : null;
      if (p !== parent) continue;
      out.push({ g, depth });
      if (depth < 6) add(g.slug, depth + 1);
    }
  };
  add(null, 0);
  return out;
}

/** A space is named for its material: "Understand "X"" reads as X here. */
const navName = (g: Goal) => (g.space ? g.statement.replace(/^Understand "(.*)"$/, "$1") : g.statement);

/** A learner's grade or level as the switch says it after their name ("" for none). */
function gradeText(l: api.LearnerRef): string {
  if (!l.grade) return "";
  return ` · ${api.gradeLabel(l.grade)}`;
}

/** What choosing an entry of the learner switch does: show that learner, edit the one shown, or add one. */
function chooseLearner(value: string, { onShowLearner, onAddLearner, onEditLearner }: Pick<ShellProps, "onShowLearner" | "onAddLearner" | "onEditLearner">): void {
  if (value === "+") onAddLearner();
  else if (value === "edit") onEditLearner();
  else onShowLearner(value);
}

/** Whose goals, standing, notebooks and study times the page shows; editing the one shown, and adding one, start here. */
function LearnerSwitch({ learners, onShowLearner, onAddLearner, onEditLearner }: Pick<ShellProps, "learners" | "onShowLearner" | "onAddLearner" | "onEditLearner">) {
  const shown = learners.find((l) => l.current);
  return (
    <label className="learner-switch">
      <span>Learner</span>
      <select
        value={shown?.id ?? ""}
        onChange={(e) => chooseLearner(e.target.value, { onShowLearner, onAddLearner, onEditLearner })}
      >
        {learners.map((l) => (
          <option key={l.id} value={l.id}>
            {api.learnerName(l)}
            {gradeText(l)}
          </option>
        ))}
        {shown && <option value="edit">Edit {api.learnerName(shown) === "You" ? "your profile" : api.learnerName(shown)}…</option>}
        <option value="+">Add a learner…</option>
      </select>
    </label>
  );
}

/** One section's goals: each a link with its progress under the name. */
function NavList({ rows, progress, activeSlug, onOpenGoal }: { rows: NavRow[] } & Pick<ShellProps, "progress" | "activeSlug" | "onOpenGoal">) {
  return (
    <ul className="nav">
      {rows.map(({ g, depth }) => (
        <li key={g.id} style={depth ? { paddingLeft: depth * 12 } : undefined}>
          {/* (The name is cut short to fit: hovering shows all of it.) */}
          <button type="button" className={g.slug === activeSlug ? "active" : ""} title={navName(g)} onClick={() => onOpenGoal(g.slug)}>
            <span className="nav-title">{navName(g)}</span>
            <span className="mini-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((progress[g.slug] ?? 0) * 100)}%` }} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Home, then the goals and the research spaces, each section with its own "add". */
function SidebarNav({ goals, progress, activeSlug, onOpenGoal, onNewGoal, onNewSpace, onHome, home }: Pick<ShellProps, "goals" | "progress" | "activeSlug" | "onOpenGoal" | "onNewGoal" | "onNewSpace" | "onHome" | "home">) {
  const space = inSpace(goals);
  return (
    <nav>
      <ul className="nav home-nav">
        <li>
          <button type="button" className={home ? "active" : ""} onClick={onHome}>
            <span className="nav-title">Home</span>
          </button>
        </li>
      </ul>
      {/* Each section's "add" sits beside its heading, where it stays put however long the list is. */}
      <div className="nav-head">
        <span className="nav-label">Goals</span>
        <button type="button" className="nav-add" aria-label="New goal" title="New goal" onClick={onNewGoal}><LuPlus aria-hidden="true" /></button>
      </div>
      <NavList rows={nested(goals).filter(({ g }) => !space(g))} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} />
      {/* Research spaces have their own place: they start from material, not from a goal. */}
      <div className="nav-head nav-section">
        <span className="nav-label">Research</span>
        <button type="button" className="nav-add" aria-label="New research space" title="New research space" onClick={onNewSpace}><LuPlus aria-hidden="true" /></button>
      </div>
      <NavList rows={nested(goals).filter(({ g }) => space(g))} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} />
    </nav>
  );
}

/** The links under the lists: the learner's other pages, and the model in use. */
function SidebarFoot({ primary, onModel, onProfile, onUsage, onStanding, onMap, onNotebooks, onQueue, queued }: Pick<ShellProps, "primary" | "onModel" | "onProfile" | "onUsage" | "onStanding" | "onMap" | "onNotebooks" | "onQueue" | "queued">) {
  return (
    <div className="sidebar-foot">
      <button type="button" className="btn ghost small" onClick={onStanding}>Standing</button>
      <button type="button" className="btn ghost small" onClick={onMap}>Map</button>
      <button type="button" className="btn ghost small" onClick={onNotebooks}>Notebooks</button>
      <button type="button" className="btn ghost small" onClick={onQueue}>
        Queue{queued > 0 && <span className="nav-count" title={`${queued} in the queue`}>{queued}</span>}
      </button>
      <button type="button" className="btn ghost small" onClick={onProfile}>Profile & study times</button>
      <button type="button" className="btn ghost small" onClick={onUsage}>Usage & cost</button>
      <button type="button" className="model-chip" onClick={onModel} title="Change model">
        <span>Model</span>
        <code>{primary ?? "not set"}</code>
      </button>
    </div>
  );
}

export function AppShell({ learners, onShowLearner, onAddLearner, onEditLearner, goals, progress, activeSlug, primary, onOpenGoal, onNewGoal, onNewSpace, onModel, onProfile, onUsage, onStanding, onMap, onNotebooks, onQueue, onHome, home, queued, children }: ShellProps) {
  return (
    <div className="app">
      <aside className="sidebar">
        <Brand />
        <LearnerSwitch learners={learners} onShowLearner={onShowLearner} onAddLearner={onAddLearner} onEditLearner={onEditLearner} />
        <SidebarNav goals={goals} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} onNewGoal={onNewGoal} onNewSpace={onNewSpace} onHome={onHome} home={home} />
        <SidebarFoot primary={primary} onModel={onModel} onProfile={onProfile} onUsage={onUsage} onStanding={onStanding} onMap={onMap} onNotebooks={onNotebooks} onQueue={onQueue} queued={queued} />
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
