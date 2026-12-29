import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import type { ConceptView, GoalSummary } from "../api.ts";
import { useBreakDown, useSameAs } from "../goalHome/conceptChanges.ts";
import { ConceptRow } from "../goalHome/ConceptRow.tsx";
import type { BuildAgain, RowTools } from "../goalHome/rowTools.ts";
import { useLessonRows } from "../goalHome/useLessonRows.ts";

const concept = (id: string, title: string, status: ConceptView["status"]) =>
  ({ id, title, masteryCriteria: "", prereqs: [], status, mastery: { estimate: null, confidence: 0, evidenceCount: 0 }, lessons: 0, practice: true, openMisconceptions: [], slips: [], lessonLength: null, autoLength: "standard" }) as unknown as ConceptView;
const concepts = [concept("open", "How agents work", "in_progress"), concept("new", "TypeScript essentials", "ready"), concept("done", "Reading JSON", "proficient")];
const goal = { id: "g", slug: "agents", statement: "Build AI agents", mode: "relaxed", language: "en" } as GoalSummary["goal"];
const summary = { goal, concepts } as GoalSummary;
const nothing = () => {};

function Rows() {
  const [again, setAgain] = useState<BuildAgain | null>(null);
  const breakDown = useBreakDown(nothing);
  const sameAs = useSameAs(breakDown.setBreaking, nothing);
  const lessons = useLessonRows(goal, summary, undefined);
  const rows = {
    goal, next: concepts[0], byId: new Map(concepts.map((c) => [c.id, c])), estimate: { session: { tokens: [27000, 352000], costUsd: null, unpriced: ["m"], free: [], calibrated: true, models: {} } }, lastLesson: new Map(), lessons, breakDown, sameAs, buildAgain: { again, setAgain },
    asOneConcept: async () => true, ownRoadmap: async () => {}, reviewing: null, setReviewing: nothing, onChanged: nothing, onOpenGoal: nothing, onStudy: nothing, onPractice: nothing, onReadLesson: undefined, onStartQueued: undefined,
  } as unknown as RowTools;
  return <ol className="concepts">{concepts.map((c, i) => <ConceptRow key={c.id} c={c} index={i + 1} rows={rows} />)}</ol>;
}

createRoot(document.getElementById("root")!).render(<div className="app"><aside className="sidebar" /><main className="main"><section className="page"><Rows /></section></main></div>);
