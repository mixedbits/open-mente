import { createRoot } from "react-dom/client";
import "../styles.css";
import { Home } from "../Home.tsx";
import type { Goal } from "../api.ts";

const goals = [
  { id: "gc", slug: "calc", statement: "Calculus", status: "active", space: false, kind: "course", mode: "relaxed", language: "en" },
  { id: "gb", slug: "biology", statement: "Biology", status: "active", space: false, kind: "course", mode: "relaxed", language: "en" },
  { id: "ga", slug: "algebra", statement: "Algebra", status: "active", space: false, kind: "course", mode: "relaxed", language: "en" },
] as Goal[];

(window as unknown as { __home: unknown }).__home = { opened: [], started: [], study: 0 };

createRoot(document.getElementById("root")!).render(
  <main className="app">
    <Home
      goals={goals}
      timezone="UTC"
      hasStudyTimes
      onOpenGoal={(slug) => (window as unknown as { __home: { opened: string[] } }).__home.opened.push(slug)}
      onStartLesson={(slug, concept) => (window as unknown as { __home: { started: unknown[] } }).__home.started.push({ slug, concept })}
      onEditStudyTimes={() => (window as unknown as { __home: { study: number } }).__home.study++}
      onNewGoal={() => {}}
      onGoalStarted={() => {}}
    />
  </main>,
);
