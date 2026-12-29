import type { ReactElement } from "react";
import * as api from "../api.ts";
import { Calendar } from "../Calendar.tsx";
import { ConnectModel } from "../ConnectModel.tsx";
import { Home } from "../Home.tsx";
import { LessonQueue } from "../LessonQueue.tsx";
import { ModelSettings } from "../ModelSettings.tsx";
import { PluginSettings } from "../PluginSettings.tsx";
import { PromptSettings } from "../PromptSettings.tsx";
import { ProfileForm } from "../ProfileForm.tsx";
import { SpaceNew } from "../Space.tsx";
import { Standing } from "../Standing.tsx";
import { StandingExam } from "../StandingExam.tsx";
import { Usage } from "../Usage.tsx";
import type { AppActions } from "./actions.ts";
import { editGoalScreen, goalScreen, newGoalScreen } from "./goalScreens.tsx";
import { assessmentScreen, notebooksScreen, pastLessonScreen, practiceScreen, readerScreen, sessionScreen, worksheetScreen } from "./lessonScreens.tsx";
import { onboarded, type AppState } from "./state.ts";
import type { View } from "./views.ts";

const WELCOME_STEPS = [
  { title: "Choose your AI", body: "OpenMente is free, and the AI that teaches you is one you choose: an online one you pay for as you use it, or one on this computer. The next page shows how, and what it costs." },
  { title: "Tell us about you", body: "Your language, time zone, and when you can study each week." },
  { title: "Set your first goal", body: "What you want to learn, why, and how good you want to get. You review the plan before anything starts." },
];

/** The page a form's Cancel goes back to: the goal that was shown, or Home, or (with no goal yet) the first goal's form. */
function pageBehind(app: AppState): View {
  if (app.goal) return "goal";
  if (app.goals.length) return "home";
  return "goal-new";
}

function welcomeScreen(app: AppState) {
  const { setView } = app;
  return (
    <section className="page">
      <div className="page-head">
        <h1>Your personal tutor for learning that takes months, not minutes.</h1>
        <p className="lede">Setup takes about five minutes. Nothing about you leaves this computer except what you send to the model you choose. Once a day it looks on GitHub for a new version, which you can turn off in Settings.</p>
      </div>
      <ol className="hero-steps">
        {WELCOME_STEPS.map((s, i) => (
          <li key={s.title}>
            <span className="n" aria-hidden="true">{i + 1}</span>
            <div>
              <h2>{s.title}</h2>
              <p>{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" className="btn" onClick={() => setView("connect")}>Get started</button>
      </div>
    </section>
  );
}

function connectScreen(app: AppState, actions: AppActions) {
  const { setup, setSetup, goal } = app;
  return setup ? (
    <ConnectModel
      state={setup}
      onSaved={(s) => {
        setSetup(s);
        void actions.load(goal?.goal.slug);
      }}
      onKept={setSetup}
      {...(setup.configured ? { onCancel: () => void actions.load(goal?.goal.slug) } : {})}
    />
  ) : null;
}

function profileScreen(app: AppState, actions: AppActions) {
  const { profile, setProfile, goal, setView, profileBack, setProfileBack, setGoals, setLearners } = app;
  const backTo = profileBack === "calendar" || profileBack === "home" ? profileBack : null;
  return (
    <ProfileForm
      initial={profile}
      onSaved={(p) => {
        setProfile(p);
        if (backTo) {
          setProfileBack(null);
          void Promise.all([api.listGoals(), api.listLearners()])
            .then(([gs, ws]) => {
              setGoals(gs);
              setLearners(ws);
            })
            .catch(() => {});
          setView(backTo);
          return;
        }
        void actions.load(goal?.goal.slug);
      }}
      {...(backTo
        ? {
            onCancel: () => {
              setProfileBack(null);
              setView(backTo);
            },
          }
        : onboarded(app)
          ? { onCancel: () => setView(pageBehind(app)) }
          : {})}
    />
  );
}

function queueScreen(app: AppState, actions: AppActions) {
  const { learners, readQueue, outputsOpen, toggleOutput } = app;
  return (
    <LessonQueue
      learners={learners}
      outputsOpen={outputsOpen}
      onToggleOutput={toggleOutput}
      onChanged={() => void readQueue()}
      onOpenGoal={(slug) => void actions.openGoal(slug)}
      // The lesson is ready: its page takes it off the shelf (asking first if another lesson is under way).
      onStart={actions.startQueued}
    />
  );
}

function standingScreen(app: AppState, actions: AppActions) {
  const { setStandingExam, setView } = app;
  return (
    <Standing
      onGoal={(slug) => void actions.load(slug)}
      onExam={(x) => {
        setStandingExam(x);
        setView("standing-exam");
      }}
    />
  );
}

function homeScreen(app: AppState, actions: AppActions) {
  const { learners, goals, profile, setView, setGoals, setProfileBack } = app;
  return (
    <Home
      key={learners.find((l) => l.current)?.id ?? ""}
      goals={goals}
      timezone={profile?.timezone ?? "UTC"}
      hasStudyTimes={(profile?.slots.length ?? 0) > 0}
      onOpenGoal={(slug) => void actions.openGoal(slug)}
      onStartLesson={(slug, concept) => void actions.startSession(slug, concept, null)}
      onEditStudyTimes={() => {
        setProfileBack("home");
        setView("profile");
      }}
      onNewGoal={() => setView("goal-new")}
      onGoalStarted={() => void api.listGoals().then(setGoals).catch(() => {})}
    />
  );
}

function calendarScreen(app: AppState, actions: AppActions) {
  const { learners, profile, goals, setView, setProfileBack } = app;
  return (
    <Calendar
      key={learners.find((l) => l.current)?.id ?? ""}
      goals={goals}
      slots={profile?.slots ?? []}
      timezone={profile?.timezone ?? "UTC"}
      onOpenGoal={(slug, target) => void actions.openGoal(slug, target)}
      onEditStudyTimes={() => {
        setProfileBack("calendar");
        setView("profile");
      }}
    />
  );
}

/** The page for the app's view: null while there is nothing to show for it. */
export function screenFor(app: AppState, actions: AppActions): ReactElement | null {
  const { goal, standingExam, setView, setBudget } = app;
  switch (app.view) {
    case "welcome":
      return welcomeScreen(app);
    case "connect":
      return connectScreen(app, actions);
    case "profile":
      return profileScreen(app, actions);
    case "learner-new":
      return <ProfileForm key="learner-new" adding initial={null} onSaved={() => void actions.load()} onCancel={() => setView(pageBehind(app))} />;
    case "space-new":
      return <SpaceNew onCreated={(slug) => void actions.load(slug)} onCancel={() => setView(pageBehind(app))} />;
    case "goal-new":
      return newGoalScreen(app, actions);
    case "goal-edit":
      return editGoalScreen(app, actions);
    case "session":
      return sessionScreen(app, actions);
    case "past-lesson":
      return pastLessonScreen(app, actions);
    case "worksheet":
      return worksheetScreen(app, actions);
    case "practice":
      return practiceScreen(app, actions);
    case "assessment":
      return assessmentScreen(app, actions);
    case "queue":
      return queueScreen(app, actions);
    case "reader":
      return readerScreen(app);
    case "notebooks":
      return notebooksScreen(app, actions);
    case "standing":
      return standingScreen(app, actions);
    case "standing-exam":
      return standingExam ? <StandingExam key={JSON.stringify(standingExam)} start={standingExam} onExit={() => setView("standing")} /> : null;
    case "usage":
      return <Usage onDone={() => void actions.load(goal?.goal.slug)} onBudgetChanged={setBudget} />;
    case "models":
      return <ModelSettings onChangePrimary={() => setView("connect")} onDone={() => void actions.load(goal?.goal.slug)} />;
    case "prompts":
      return <PromptSettings />;
    case "plugins":
      return <PluginSettings />;
    case "home":
      return homeScreen(app, actions);
    case "calendar":
      return calendarScreen(app, actions);
    case "goal":
      return goalScreen(app, actions);
    default:
      return null;
  }
}
