import { useEffect, useState } from "react";
import * as api from "./api.ts";
import type { BudgetStatus } from "./api.ts";
import { QueueContext } from "./queueContext.ts";
import { HowMadeContext, type MadeTarget } from "./howMade.ts";
import { HowMadeDialog } from "./HowMade.tsx";
import type { StandingExamStart } from "./StandingExam.tsx";
import type { AssessmentStart } from "./Assessment.tsx";
import { appActions } from "./app/actions.ts";
import { alerts } from "./app/alerts.tsx";
import { FolderProvider } from "./app/FolderList.tsx";
import { AppShell } from "./app/AppShell.tsx";
import { NewVersion } from "./app/NewVersion.tsx";
import { keepSessionGoal, sessionGoal } from "./app/asked.ts";
import { Onboarding, onboardingStep } from "./app/Onboarding.tsx";
import { StudyPlanDialog } from "./StudyPlanDialog.tsx";
import { screenFor } from "./app/screens.tsx";
import { isSettings, SettingsTabs } from "./app/SettingsTabs.tsx";
import { onboarded, useLoadedState, useOpenPageState, type AppState } from "./app/state.ts";
import { toasts } from "./app/toasts.tsx";
import { useLessonQueue, useLessonQueueHeld } from "./app/useLessonQueue.ts";

export function App() {
  const loaded = useLoadedState();
  const openPage = useOpenPageState();
  const { setup, profile, learners, goals, progress, goal, view, setView, setLoadError } = loaded;
  const { openTarget, setOpenTarget, studyPlanOpen, setStudyPlanOpen, setStudyPlanSaves } = openPage;
  const lessonQueue = useLessonQueue(view === "loading");
  // Changing models pauses the queue: the lesson being built is built again with the new model once that is done.
  const changingModels = view === "models" || view === "connect";
  useLessonQueueHeld(changingModels);
  const [budget, setBudget] = useState<BudgetStatus | null>(null);
  const [assessment, setAssessment] = useState<AssessmentStart | null>(null);
  const [standingExam, setStandingExam] = useState<StandingExamStart | null>(null);
  const [studyError, setStudyError] = useState<string | null>(null);

  const app: AppState = { ...loaded, ...openPage, ...lessonQueue, budget, setBudget, assessment, setAssessment, standingExam, setStandingExam, studyError, setStudyError };
  const actions = appActions(app);

  useEffect(() => {
    // A reload stays on the goal it showed; opening the app starts at Home (HM1).
    actions.load(sessionGoal() ?? undefined).catch(() => setLoadError(true));
  }, []);
  // (Kept for the window's life: a reload reads it, a new window doesn't have it.)
  useEffect(() => {
    if (view === "goal" && goal) keepSessionGoal(goal.goal.slug);
    else if (view === "home" || view === "calendar") keepSessionGoal(null);
  }, [view, goal?.goal.slug]);

  // A new page starts at the top (and shows any banner), not where the last one was scrolled to.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view, goal?.goal.id]);

  // Why a lesson couldn't be queued is about the page it was asked from: another page doesn't carry it.
  useEffect(() => {
    setStudyError(null);
  }, [view, goal?.goal.id]);

  // A calendar target is for opening that page once: leaving the goal lets it go.
  useEffect(() => {
    if (view !== "goal") setOpenTarget(null);
  }, [view, setOpenTarget]);

  // How a lesson or a roadmap was made (PX1): shown over the page it was opened from, which stays as it is.
  const [howMade, setHowMade] = useState<MadeTarget | null>(null);

  const errors = alerts(app);
  const content = screenFor(app, actions);

  if (view === "loading") return <main className="onboarding">{errors}</main>;

  if (onboarded(app)) {
    return (
      <QueueContext.Provider value={{ queue: lessonQueue.queue, queueChanged: lessonQueue.queueChanged }}>
      <HowMadeContext.Provider value={setHowMade}>
      <FolderProvider refreshGoals={app.setGoals} key={learners.find(l => l.current)?.id ?? ""}>
      <AppShell
        onMoved={(id, folderId, kind = "goal") => app.setGoals(list => list.map(g => {
          if (g.id !== id) return g;
          const next = { ...g };
          if (kind === "research") {
            if (folderId) next.researchFolderId = folderId;
            else delete next.researchFolderId;
          } else if (folderId) next.folderId = folderId;
          else delete next.folderId;
          return next;
        }))}
        learners={learners}
        onShowLearner={actions.showLearner}
        onAddLearner={() => setView("learner-new")}
        goals={goals}
        progress={progress}
        activeSlug={view === "goal" ? (goal?.goal.slug ?? null) : null}
        primary={setup?.primary ?? null}
        onOpenGoal={(slug) => void actions.openGoal(slug)}
        onNewGoal={() => setView("goal-new")}
        onNewSpace={() => setView("space-new")}
        onModel={() => setView("models")}
        onSettings={() => setView("profile")}
        settings={isSettings(view)}
        onStanding={() => setView("standing")}
        onNotebooks={() => setView("notebooks")}
        onQueue={() => setView("queue")}
        onHome={() => setView("home")}
        home={view === "home"}
        onCalendar={() => setView("calendar")}
        calendar={view === "calendar"}
        queued={lessonQueue.queued}
        tutorsAtWork={lessonQueue.tutorsAtWork}
      >
        {toasts(app, actions)}
        <div className="page">
          {errors}
          <NewVersion />
          {isSettings(view) && <SettingsTabs view={view} learner={profile?.name?.trim() || "Your profile"} onView={setView} />}
          {content}
        </div>
      </AppShell>
      </FolderProvider>
      {studyPlanOpen && (
        <StudyPlanDialog
          goals={goals}
          onClose={() => setStudyPlanOpen(false)}
          onSaved={(slots) => {
            setStudyPlanOpen(false);
            if (profile) loaded.setProfile({ ...profile, slots });
            setStudyPlanSaves((n) => n + 1);
            // The hours a week changed too, also those of the goal behind the page shown.
            void api.listGoals().then(app.setGoals).catch(() => {});
            if (goal) void api.getGoal(goal.goal.slug).then((g) => loaded.goalRef.current?.goal.id === g.goal.id && loaded.setGoal(g)).catch(() => {});
          }}
        />
      )}
      {howMade && <HowMadeDialog key={`${howMade.kind}-${howMade.id}`} target={howMade} onClose={() => setHowMade(null)} />}
      </HowMadeContext.Provider>
      </QueueContext.Provider>
    );
  }

  const step = onboardingStep(view);
  return (
    <Onboarding {...(step !== undefined ? { step } : {})}>
      {errors}
      {content}
    </Onboarding>
  );
}
