import * as api from "../api.ts";
import type { GoalSummary } from "../api.ts";
import { GoalForm } from "../GoalForm.tsx";
import { GoalHome } from "../GoalHome.tsx";
import { SpaceRoom } from "../SpaceRoom.tsx";
import type { AppActions } from "./actions.ts";
import { onboarded, weeklyHours, type AppState } from "./state.ts";

export function newGoalScreen(app: AppState, actions: AppActions) {
  const { profile, learners, goals, goal, setView } = app;
  const learnerId = learners.find((l) => l.current)?.id ?? "";
  return (
    <GoalForm
      key={learnerId}
      first={!onboarded(app)}
      weeklyHours={weeklyHours(app)}
      learnerId={learnerId}
      learnerGrade={profile?.grade ?? null}
      onCreated={(g) => void actions.load(g.goal.slug)}
      {...(onboarded(app) && goals.length ? { onCancel: () => setView(goal ? "goal" : "home") } : {})}
    />
  );
}

/** How far a goal's roadmap has got, for its form: none yet, built but not started, or started. */
function roadmapState(goal: GoalSummary): "none" | "unstarted" | "started" {
  if (goal.concepts.length === 0) return "none";
  if (goal.canRebuild) return "unstarted";
  return "started";
}

export function editGoalScreen(app: AppState, actions: AppActions) {
  const { goal, profile, setGoal, setView } = app;
  return goal ? (
    <GoalForm
      key={goal.goal.id}
      first={false}
      weeklyHours={weeklyHours(app)}
      learnerGrade={profile?.grade ?? null}
      editing={goal.goal}
      roadmap={roadmapState(goal)}
      extension={goal.extension ?? null}
      onRaised={() => void actions.load(goal.goal.slug)}
      onProposalChanged={() => void api.getGoal(goal.goal.slug).then(setGoal).catch(() => {})}
      onCreated={(g) => void actions.load(g.goal.slug)}
      onDeleted={() => void actions.load()}
      onCancel={() => setView("goal")}
    />
  ) : null;
}

function spaceScreen(app: AppState, actions: AppActions, goal: GoalSummary) {
  const { setGoals, setView } = app;
  return (
    <SpaceRoom
      key={goal.goal.id}
      summary={goal}
      onChanged={() => void actions.load(goal.goal.slug)}
      // A goal started from the space joins the sidebar; you stay in the space.
      onGoalStarted={() => void api.listGoals().then(setGoals).catch(() => {})}
      onOpenGoal={(slug) => void actions.load(slug)}
      onEdit={() => setView("goal-edit")}
      onNotebooks={() => setView("notebooks")}
    />
  );
}

function roadmapScreen(app: AppState, actions: AppActions, goal: GoalSummary) {
  const { setView, setPracticeConcept, setWorksheetId, setReading, setReadingAt, setAssessment, readQueue, openTarget } = app;
  return (
    <GoalHome
      key={goal.goal.id}
      summary={goal}
      openTarget={openTarget?.slug === goal.goal.slug ? openTarget : null}
      onChanged={() => void actions.load(goal.goal.slug)}
      onEdit={() => setView("goal-edit")}
      onEditStudyTimes={() => app.setStudyPlanOpen(true)}
      onPractice={(id) => {
        setPracticeConcept(id);
        setView("practice");
      }}
      onWorksheet={(id) => {
        setWorksheetId(id);
        setView("worksheet");
      }}
      onOpenGoal={(slug) => void actions.load(slug)}
      onSession={(context) => void actions.startSession(goal.goal.slug, null, context?.trim() || null)}
      onStudy={(c) => void actions.startSession(goal.goal.slug, c, null)}
      onReadLesson={(id) => actions.readLesson(id, "goal")}
      onQueued={() => void readQueue()}
      onStartQueued={actions.startQueued}
      onRead={(id, passage) => {
        setReading(id);
        setReadingAt({ passage: passage ?? null, from: "goal" });
        setView("reader");
      }}
      onNotebooks={() => setView("notebooks")}
      onAssessment={(start) => {
        setAssessment(start);
        setView("assessment");
      }}
    />
  );
}

export function goalScreen(app: AppState, actions: AppActions) {
  const { goal } = app;
  // A research space is its document, not a roadmap (D66).
  if (goal?.goal.space) return spaceScreen(app, actions, goal);
  return goal ? roadmapScreen(app, actions, goal) : null;
}
