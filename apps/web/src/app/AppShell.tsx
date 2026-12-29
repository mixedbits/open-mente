import type { ReactNode } from "react";
import { GoalFolders, ResearchFolders } from "./GoalFolders.tsx";
import { LuFolderInput, LuSettings } from "react-icons/lu";
import * as api from "../api.ts";
import type { Goal } from "../api.ts";
import { inSpace } from "../Home.tsx";
import { Brand } from "./Onboarding.tsx";

export interface ShellProps {
  onMoved: (id: string, folderId: string | null, kind?: "goal" | "research") => void;
  /** Everyone who learns here (D99); the one marked current is who the page shows. */
  learners: api.LearnerRef[];
  onShowLearner: (id: string) => void;
  onAddLearner: () => void;
  goals: Goal[];
  progress: Record<string, number>;
  activeSlug: string | null;
  primary: string | null;
  onOpenGoal: (slug: string) => void;
  onNewGoal: () => void;
  onNewSpace: () => void;
  onModel: () => void;
  /** The settings (SN2), and whether one of their pages is shown. */
  onSettings: () => void;
  settings: boolean;
  onStanding: () => void;
  onNotebooks: () => void;
  onQueue: () => void;
  /** The home page (HM1), and whether it is the page shown. */
  onHome: () => void;
  home: boolean;
  /** The calendar (CAL2), and whether it is the page shown. */
  onCalendar: () => void;
  calendar: boolean;
  /** Lessons in the queue (waiting, being built, ready, or failed), for the count beside its link. */
  queued: number;
  /** Goals whose tutor is at work (JB1): marked in the lists, so a change left running is seen to go on. */
  tutorsAtWork?: api.TutorAtWork[];
  children: ReactNode;
}

export type NavRow = { g: Goal & { parentSlug?: string | null }; depth: number };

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

/** What choosing an entry of the learner switch does: show that learner, or add one. */
function chooseLearner(value: string, { onShowLearner, onAddLearner }: Pick<ShellProps, "onShowLearner" | "onAddLearner">): void {
  if (value === "+") onAddLearner();
  else onShowLearner(value);
}

/** Whose goals, standing, notebooks and study times the page shows; adding a learner starts here (editing one is in Settings). */
function LearnerSwitch({ learners, onShowLearner, onAddLearner }: Pick<ShellProps, "learners" | "onShowLearner" | "onAddLearner">) {
  const shown = learners.find((l) => l.current);
  return (
    <label className="learner-switch">
      <span>Learner</span>
      <select
        value={shown?.id ?? ""}
        onChange={(e) => chooseLearner(e.target.value, { onShowLearner, onAddLearner })}
      >
        {learners.map((l) => (
          <option key={l.id} value={l.id}>
            {api.learnerName(l)}
            {gradeText(l)}
          </option>
        ))}
        <option value="+">Add a learner…</option>
      </select>
    </label>
  );
}

/** What a goal's row says while its tutor is at work (JB1). */
export function atWorkText(g: Goal, work: api.TutorAtWork): string {
  if (!work.changing) return "The tutor is answering…";
  if (g.space) return "Changing your copy…";
  return "Changing a lesson…";
}

/** One section's goals: each a link with its progress under the name, and a line while its tutor is at work. */
function NavList({ rows, move, progress, activeSlug, onOpenGoal, tutorsAtWork = [] }: { rows: NavRow[]; move?: (g: Goal) => void } & Pick<ShellProps, "progress" | "activeSlug" | "onOpenGoal" | "tutorsAtWork">) {
  return (
    <ul className="nav">
      {rows.map(({ g, depth }) => (
        <li key={g.id} data-move-root={move && !depth && !g.parentSlug ? g.id : undefined} style={depth ? { paddingLeft: depth * 12 } : undefined}>
          {/* (The name is cut short to fit: hovering shows all of it.) */}
          <button type="button" className={g.slug === activeSlug ? "active" : ""} title={navName(g)} onClick={() => onOpenGoal(g.slug)}>
            <span className="nav-title">{navName(g)}</span>
            <AtWork g={g} tutorsAtWork={tutorsAtWork} />
            <span className="mini-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((progress[g.slug] ?? 0) * 100)}%` }} />
            </span>
          </button>
          {move && !depth && !g.parentSlug && <button type="button" className="move-goal" title="Drag or click to move to a folder" aria-label={`Move ${navName(g)} to folder`} onClick={() => move(g)}><LuFolderInput aria-hidden /></button>}
        </li>
      ))}
    </ul>
  );
}

/** The line under a goal's name while its tutor is at work (JB1); nothing otherwise. */
function AtWork({ g, tutorsAtWork }: { g: Goal; tutorsAtWork: api.TutorAtWork[] }) {
  const work = tutorsAtWork.find((w) => w.goal === g.slug);
  if (!work) return null;
  return <span className="nav-busy">{atWorkText(g, work)}</span>;
}

/** Home, then the goals and the research spaces, each section with its own "add". */
function SidebarNav({ learners, onMoved, goals, progress, activeSlug, onOpenGoal, onNewGoal, onNewSpace, onHome, home, onCalendar, calendar, tutorsAtWork }: Pick<ShellProps, "learners" | "onMoved" | "goals" | "progress" | "activeSlug" | "onOpenGoal" | "onNewGoal" | "onNewSpace" | "onHome" | "home" | "onCalendar" | "calendar" | "tutorsAtWork">) {
  const space = inSpace(goals);
  const owner = learners.find(l => l.current)?.id ?? "";
  return (
    <nav>
      <ul className="nav home-nav">
        <li>
          <button type="button" className={home ? "active" : ""} onClick={onHome}>
            <span className="nav-title">Home</span>
          </button>
        </li>
        <li>
          <button type="button" className={calendar ? "active" : ""} onClick={onCalendar}>
            <span className="nav-title">Calendar</span>
          </button>
        </li>
      </ul>
      {/* Each section's "add" sits beside its heading, where it stays put however long the list is. */}
      <GoalFolders key={owner} owner={owner} rows={nested(goals).filter(({ g }) => !space(g))} active={activeSlug} onMoved={onMoved} onNewGoal={onNewGoal}>
        {(rows, move) => <NavList rows={rows} {...(move ? { move } : {})} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} tutorsAtWork={tutorsAtWork} />}
      </GoalFolders>
      {/* Research spaces have their own place: they start from material, not from a goal. */}
      <ResearchFolders key={"research-" + owner} owner={owner} rows={nested(goals).filter(({ g }) => space(g))} active={activeSlug} onMoved={onMoved} onNewSpace={onNewSpace}>
        {(rows, move) => <NavList rows={rows} {...(move ? { move } : {})} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} tutorsAtWork={tutorsAtWork} />}
      </ResearchFolders>
    </nav>
  );
}

/** A model's name without its provider: "anthropic/claude-opus-5-5" reads as claude-opus-5-5. */
const modelName = (ref: string) => ref.slice(ref.indexOf("/") + 1);

/** The links under the lists: the learner's other pages, then the settings and the model in use on one row. */
function SidebarFoot({ primary, onModel, onSettings, settings, onStanding, onNotebooks, onQueue, queued }: Pick<ShellProps, "primary" | "onModel" | "onSettings" | "settings" | "onStanding" | "onNotebooks" | "onQueue" | "queued">) {
  return (
    <div className="sidebar-foot">
      <button type="button" className="btn ghost small" onClick={onStanding}>Standing</button>
      <button type="button" className="btn ghost small" onClick={onNotebooks}>Notebooks</button>
      <button type="button" className="btn ghost small" onClick={onQueue}>
        Queue{queued > 0 && <span className="nav-count" title={`${queued} in the queue`}>{queued}</span>}
      </button>
      <div className="settings-row">
        <button type="button" className={`settings-gear${settings ? " active" : ""}`} aria-label="Settings" title="Settings" onClick={onSettings}><LuSettings aria-hidden="true" /></button>
        <button type="button" className="model-chip" onClick={onModel} aria-label={primary ? `Change model: ${modelName(primary)}` : "Change model"} title={primary ? `Change model (${primary})` : "Change model"}>
          <code>{primary ? modelName(primary) : "No model set"}</code>
        </button>
      </div>
    </div>
  );
}

export function AppShell({ onMoved, learners, onShowLearner, onAddLearner, goals, progress, activeSlug, primary, onOpenGoal, onNewGoal, onNewSpace, onModel, onSettings, settings, onStanding, onNotebooks, onQueue, onHome, home, onCalendar, calendar, queued, tutorsAtWork, children }: ShellProps) {
  return (
    <div className="app">
      <aside className="sidebar">
        <Brand />
        <LearnerSwitch learners={learners} onShowLearner={onShowLearner} onAddLearner={onAddLearner} />
        <SidebarNav learners={learners} onMoved={onMoved} goals={goals} progress={progress} activeSlug={activeSlug} onOpenGoal={onOpenGoal} onNewGoal={onNewGoal} onNewSpace={onNewSpace} onHome={onHome} home={home} onCalendar={onCalendar} calendar={calendar} {...(tutorsAtWork ? { tutorsAtWork } : {})} />
        <SidebarFoot primary={primary} onModel={onModel} onSettings={onSettings} settings={settings} onStanding={onStanding} onNotebooks={onNotebooks} onQueue={onQueue} queued={queued} />
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
