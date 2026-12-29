import { useEffect, useState } from "react";
import type { AssessmentStart } from "./Assessment.tsx";
import type * as api from "./api.ts";
import type { GoalSummary } from "./api.ts";
import { useGoalEstimate } from "./CostEstimate.tsx";
import { PlanBuilder } from "./PlanBuilder.tsx";
import { Library } from "./Library.tsx";
import { CourseResources } from "./CourseResources.tsx";
import { SpaceAssumes, SpaceStart } from "./Space.tsx";
import { SpaceSummary } from "./SpaceSummary.tsx";
import { Explanations } from "./Explanations.tsx";
import { WorksheetsPanel } from "./Worksheets.tsx";
import { useAssessments } from "./goalHome/assessments.ts";
import { useBigTopic, useBreakDown, useSameAs } from "./goalHome/conceptChanges.ts";
import { CoverOffer, useTopicCover } from "./goalHome/CoverOffer.tsx";
import { goalProgress, roadmapGroups } from "./goalHome/facts.ts";
import { FilesPanel, useGoalFiles } from "./goalHome/FilesPanel.tsx";
import { GoalHeader } from "./goalHome/GoalHeader.tsx";
import { GoalStats } from "./goalHome/GoalStats.tsx";
import { GoalTools, StartedFigure, useGoalTools } from "./goalHome/GoalTools.tsx";
import { MilestoneSection } from "./goalHome/MilestoneSection.tsx";
import { PluginSuggestion } from "./goalHome/PluginSuggestion.tsx";
import { ExtensionPanel, MissedNudge } from "./goalHome/Notices.tsx";
import { PlanFacts, useRebuild } from "./goalHome/PlanFacts.tsx";
import { RedoDialog, useRoadmapRedo } from "./goalHome/RedoDialog.tsx";
import type { BuildAgain, RowTools } from "./goalHome/rowTools.ts";
import { UpNext } from "./goalHome/UpNext.tsx";
import { useReportCards } from "./reportCard/useReportCards.ts";
import { useLastLessons, useLessonRows } from "./goalHome/useLessonRows.ts";

export { conceptLabel, conceptProgress, MASTERED_AT, standing } from "./goalHome/conceptText.ts";

/** A goal's home: where things stand, what's next, and where the readable files live. */
interface Props {
  summary: GoalSummary;
  onChanged: () => void;
  onEdit: () => void;
  onEditStudyTimes: () => void;
  onPractice: (conceptId: string) => void;
  /** Open a worksheet. */
  onWorksheet: (id: string) => void;
  /** Open another goal (a sub-goal, or one above this). */
  onOpenGoal: (slug: string) => void;
  /** Start a session about this concept: a lesson, a check and practice, on the spot. */
  onStudy: (concept: { id: string; title: string }) => void;
  /** A lesson was added to the lesson queue (QU1). */
  onQueued?: () => void;
  /** Opens a lesson the queue built (as the Queue page does). */
  onStartQueued?: (item: api.QueueItem) => void;
  /** Read a finished lesson again, as it was taken (LS1). */
  onReadLesson?: (sessionId: string) => void;
  /** Start the next session, optionally with what it should focus on (H1). */
  onSession: (context?: string) => void;
  onAssessment: (start: AssessmentStart) => void;
  /** Open a resource's saved copy in the reader (RD1). */
  onRead: (sourceId: number, passage?: string) => void;
  onNotebooks: () => void;
  /** From the calendar (CAL2): the concept or homework assignment to show when the page opens. */
  openTarget?: { conceptId?: string | null; assignmentId?: number | null } | null;
}

export function GoalHome({ summary, onChanged, onEdit, onEditStudyTimes, onPractice, onWorksheet, onOpenGoal, onStudy, onQueued, onStartQueued, onReadLesson, onSession, onAssessment, onRead, onNotebooks, openTarget = null }: Props) {
  const { goal, concepts, plan } = summary;
  const byId = new Map(concepts.map((c) => [c.id, c]));
  const order = new Map(concepts.map((c, i) => [c.id, i + 1]));
  const groups = roadmapGroups(summary.milestones, concepts, byId);
  const files = useGoalFiles(goal);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  /** Bumped when a course resource is kept: the resources list below is read again. */
  const [libraryKey, setLibraryKey] = useState(0);
  const [focusOpen, setFocusOpen] = useState(false);
  // "Start the roadmap over" (destructive): what it would remove and cost, shown before confirming.
  // The dialog remembers which goal it was opened for, and only ever acts on that one.
  const roadmapRedo = useRoadmapRedo(goal, onChanged);
  // "Break this down": the concept being given its own roadmap, and what the learner says it should cover.
  const breakDown = useBreakDown(onOpenGoal);
  // A big topic that's up next: plan its roadmap (with what the learner says it should cover), or study it as one concept.
  const topic = useBigTopic(breakDown.setBreaking, onChanged, onOpenGoal);
  const { setTopicContext, setTopicError } = topic;
  // A concept being said to be the same as one in another goal (D93): the others to pick from, once read.
  const sameAs = useSameAs(breakDown.setBreaking, onChanged);
  // A topic's own goal with no roadmap yet: use a goal the learner already has for the topic instead (D96).
  const offer = useTopicCover(summary, onChanged, onOpenGoal, sameAs.setRowError);
  const [focus, setFocus] = useState("");
  // "Build it again" (QF1): the concept whose lesson is to be built again, and the focus typed for the new one.
  const [again, setAgain] = useState<BuildAgain | null>(null);
  const rebuilder = useRebuild(goal, onChanged);
  const estimate = useGoalEstimate(goal.slug, summary);
  // The latest finished lesson on each concept (LS1): read again from its row, at no cost.
  const lastLesson = useLastLessons(goal, summary);
  // What each concept row shows (T4): the lesson queue (QU1), the goal's own lesson (under way or prepared ahead),
  // and the flashcards due on each concept. Looked at again every few seconds while a lesson of this goal is being built.
  const lessons = useLessonRows(goal, summary, onQueued, onChanged);
  // A worksheet made through the queue (WQ1): the page's own copy of the queue follows it while it is made, and the
  // list of worksheets is read again once it is.
  const worksheetQueued = () => {
    onQueued?.();
    lessons.setLookAgain((n) => n + 1);
  };
  const madeWorksheets = lessons.queueView.items.filter((i) => i.kind === "worksheet" && i.goalSlug === goal.slug && i.state === "ready").map((i) => i.id).join(",");
  // A concept whose due cards are being reviewed on its row.
  const [reviewing, setReviewing] = useState<string | null>(null);
  const reportCards = useReportCards(goal.slug, summary);
  const assessments = useAssessments(goal, summary, concepts, lessons.queueView.items);
  // The tutor that can be asked about the plan and to change the roadmap (D94): once there is a roadmap, and not in a
  // research space, which has its own beside its document.
  const hasTutor = plan?.status === "approved" && !goal.space && concepts.length > 0;
  const tools = useGoalTools(goal, hasTutor, openTarget);
  // From the calendar: scroll the concept's row into view, and mark it.
  useEffect(() => {
    if (!openTarget?.conceptId) return;
    const row = document.getElementById(`concept-${openTarget.conceptId}`);
    row?.scrollIntoView({ block: "center" });
  }, [openTarget?.conceptId, goal.id]);
  // Concepts that can be on a worksheet (D103): they have practice of their own.
  const sheetConcepts = hasTutor ? concepts.filter((c) => c.onPaper && !c.subgoal && !c.big && !c.sameAs).map((c) => ({ id: c.id, title: c.title })) : [];
  const progress = goalProgress(concepts);
  const chosenToday = summary.chosenToday ? concepts.find((c) => c.id === summary.chosenToday!.conceptId) : null;
  const next = chosenToday && !chosenToday.optional && !chosenToday.big && !chosenToday.subgoal && !chosenToday.sameAs && chosenToday.status !== "locked" ? chosenToday : progress.next;
  // What was typed for one big topic isn't sent for the next.
  useEffect(() => {
    setTopicContext("");
    setTopicError(null);
  }, [next?.id]);

  const rows: RowTools = {
    goal,
    next,
    byId,
    focusConceptId: openTarget?.conceptId ?? null,
    estimate,
    lastLesson,
    lessons,
    breakDown,
    sameAs,
    buildAgain: { again, setAgain },
    asOneConcept: topic.asOneConcept,
    ownRoadmap: offer.ownRoadmap,
    reviewing,
    setReviewing,
    onChanged,
    onOpenGoal,
    onStudy,
    onPractice,
    onReadLesson,
    onStartQueued,
  };

  const page = `page ${hasTutor ? `workspace ${tools.panelShown ? "with-tutor" : ""}` : ""}`;
  const strip = hasTutor && <GoalTools goal={goal} tools={tools} sheetConcepts={sheetConcepts} homework={plan?.status === "approved" && !goal.space ? concepts.map((c) => ({ id: c.id, title: c.title })) : []} onWorksheet={onWorksheet} onChanged={onChanged} onQueued={worksheetQueued} onReadLesson={onReadLesson} />;
  // The strip stands first in both, so that what is open or half typed in it stays.
  if (tools.started) {
    return (
      <section className={page}>
        {strip}
        <StartedFigure goal={goal} start={tools.started} onBack={() => tools.setStarted(null)} />
      </section>
    );
  }

  return (
    <section className={page}>
      {/* The goal's tutor is where every tutor is (D88): a tool in the strip down the right edge, its conversation in the panel docked beside it. */}
      {strip}
      <GoalHeader summary={summary} onEdit={onEdit} onOpenGoal={onOpenGoal} openRedo={roadmapRedo.openRedo} />
      {!goal.space && <PluginSuggestion goalId={goal.id} onAdded={tools.pluginAdded} />}
      {summary.extension && <ExtensionPanel goal={goal} extension={summary.extension} onEdit={onEdit} />}

      {/* A goal you already have may be this topic (D96): offered before a new roadmap is built for it. Nothing is spent. */}
      {concepts.length === 0 && plan?.status !== "draft" && goal.parentConceptId && (summary.fits?.length ?? 0) > 0 && <CoverOffer summary={summary} offer={offer} />}

      {concepts.length === 0 ? (
        <PlanBuilder summary={summary} onChanged={onChanged} onEditStudyTimes={onEditStudyTimes} {...(goal.space ? { start: <SpaceStart summary={summary} onRead={onRead} /> } : {})} />
      ) : (
        <>
          <GoalStats summary={summary} progress={progress} />
          <UpNext
            next={next}
            neededHere={progress.neededHere}
            lessonsDone={progress.lessonsDone}
            dueCards={summary.dueCards}
            estimate={estimate}
            topic={topic}
            focus={focus}
            setFocus={setFocus}
            focusOpen={focusOpen}
            setFocusOpen={setFocusOpen}
            onOpenGoal={onOpenGoal}
            onSession={onSession}
            onChanged={onChanged}
            built={(lessons.ownLesson?.status === "active" && lessons.ownLesson.focusId === next?.id) || lessons.queuedLessons.some((i) => i.conceptId === next?.id && (i.state === "ready" || i.state === "building"))}
          />

          {goal.mode === "strict" && summary.missed?.nudge && <MissedNudge missed={summary.missed} onEdit={onEdit} onEditStudyTimes={onEditStudyTimes} />}

          {/* The plan's facts, each in a line: what matters is read at a glance, the detail and its actions open on request.
              One thing to do (Up next) stays above; this is what the plan will take, in time and in money. */}
          <PlanFacts
            summary={summary}
            estimate={estimate}
            assessments={assessments}
            testable={progress.testable}
            rebuilder={rebuilder}
            confirmRebuild={confirmRebuild}
            setConfirmRebuild={setConfirmRebuild}
            onChanged={onChanged}
            onEditStudyTimes={onEditStudyTimes}
            onAssessment={onAssessment}
            queue={lessons.queueView.items}
          />

          {groups.map((g, gi) => (
            <MilestoneSection key={g.title || gi} g={g} gi={gi} order={order} rows={rows} summary={summary} assessments={assessments} onAssessment={onAssessment} queue={lessons.queueView.items} cards={reportCards.filter((c) => c.milestoneId === g.id)} />
          ))}
        </>
      )}

      {roadmapRedo.redo && <RedoDialog redo={roadmapRedo.redo} setRedo={roadmapRedo.setRedo} startOver={roadmapRedo.startOver} onModelChanged={() => void roadmapRedo.refreshCost()} />}

      {plan?.status === "approved" && <Explanations slug={goal.slug} />}
      {goal.space && plan?.status === "approved" && <SpaceAssumes summary={summary} onOpenGoal={onOpenGoal} />}
      {goal.space && plan?.status === "approved" && <SpaceSummary slug={goal.slug} version={summary.concepts.map((c) => c.status).join()} onNotebooks={onNotebooks} />}
      {/* A course from a CSV: its rows' links, to download into the resources below (SC2a). Kept, the list is read again. */}
      {plan?.status === "approved" && concepts.length > 0 && <CourseResources slug={goal.slug} onKept={() => setLibraryKey((k) => k + 1)} />}
      {plan?.status === "approved" && concepts.length > 0 && <Library key={libraryKey} slug={goal.slug} concepts={concepts.map((c) => ({ id: c.id, title: c.title }))} onRead={onRead} />}

      {/* Worksheets (D103) made for this goal; one is made from the strip at the right. */}
      {plan?.status === "approved" && !goal.space && <WorksheetsPanel key={`${tools.sheetsRead}:${madeWorksheets}`} slug={goal.slug} onOpen={onWorksheet} />}

      <FilesPanel summary={summary} files={files} />
    </section>
  );
}
