import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import type { LessonQueueView, QueueItem } from "../api.ts";
import { QueueContext } from "../queueContext.ts";
import { Session } from "../Session.tsx";

const page = window as unknown as { __setQueue: (view: LessonQueueView) => void; __started: QueueItem[] };
page.__started = [];
const nothing = () => {};

function Lesson() {
  const [queue, setQueue] = useState<LessonQueueView>({ items: [], held: false });
  page.__setQueue = setQueue;
  return (
    <QueueContext.Provider value={{ queue, queueChanged: setQueue }}>
      <Session slug="agents" goalStatement="Build AI agents" conceptId="loops" conceptTitle="How agents work" onExit={nothing} onGoalStarted={nothing} onOpenGoal={nothing} onWorksheet={nothing} onStartQueued={(item) => page.__started.push(item)} />
    </QueueContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<div className="app"><aside className="sidebar" /><main className="main"><Lesson /></main></div>);
