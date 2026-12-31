import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { Calendar } from "../Calendar.tsx";
import { StudyPlanDialog } from "../StudyPlanDialog.tsx";
import type { CalendarPlan, Goal } from "../api.ts";
import { addDays, todayInTimezone, weekdayOf } from "../calendarPage.ts";

const timezone = "UTC";
const today = todayInTimezone(timezone);
const goals = [
  { id: "ga", slug: "algebra", statement: "Algebra", status: "active", space: false },
  { id: "gb", slug: "biology", statement: "Biology", status: "active", space: false },
] as Goal[];
const plan: CalendarPlan = {
  generatedAt: "2026-01-05T12:00:00.000Z",
  timezone,
  issues: [],
  classes: [
    {
      kind: "class",
      id: "class:a",
      conceptId: "ca",
      title: "Eigenvalues",
      masteryCriteria: "Find eigenpairs",
      goalId: "ga",
      goalSlug: "algebra",
      goalStatement: "Algebra",
      status: "planned",
      minutes: 60,
      days: [{ date: today, start: "18:00", minutes: 60 }],
      late: [],
    },
    {
      kind: "class",
      id: "class:f",
      conceptId: "cf",
      title: "Fourier series",
      masteryCriteria: "Expand periodic functions",
      goalId: "ga",
      goalSlug: "algebra",
      goalStatement: "Algebra",
      status: "planned",
      minutes: 60,
      days: [{ date: today, start: "18:30", minutes: 60 }],
      late: [],
    },
    {
      kind: "class",
      id: "class:b",
      conceptId: "cb",
      title: "Cells",
      masteryCriteria: "Explain cells",
      goalId: "gb",
      goalSlug: "biology",
      goalStatement: "Biology",
      status: "studied",
      minutes: 45,
      days: [{ date: today, start: "10:00", minutes: 45 }],
      late: [],
    },
  ],
  events: [
    { kind: "homework", id: "homework:1", date: addDays(today, 1), title: "Problem set 1", goalId: "gb", goalSlug: "biology", goalStatement: "Biology", assignmentId: 1, conceptId: "cb" },
  ],
};

(window as unknown as { __calendarPlan: CalendarPlan }).__calendarPlan = plan;

function Harness() {
  const [slots, setSlots] = useState([{ weekday: weekdayOf(today), start: "17:00", minutes: 30 }]);
  const [planOpen, setPlanOpen] = useState(location.search === "?plan");
  return (
  <main className="main">
    <div className="page">
      <Calendar
        goals={goals}
        slots={slots}
        timezone={timezone}
        initialPlan={plan}
        onOpenGoal={(slug, target) => {
          (window as unknown as { __calendarOpen?: unknown }).__calendarOpen = { slug, target };
        }}
        onEditStudyTimes={() => {
          (window as unknown as { __calendarStudy?: boolean }).__calendarStudy = true;
          setPlanOpen(true);
        }}
      />
      {planOpen && (
        <StudyPlanDialog
          goals={goals}
          onClose={() => setPlanOpen(false)}
          onSaved={(next) => {
            setSlots(next);
            setPlanOpen(false);
          }}
        />
      )}
    </div>
  </main>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
