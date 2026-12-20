import { useState } from "react";
import * as api from "../api.ts";
import type { StoredReportCard } from "../api.ts";
import { latestLessons } from "../goalHome/useLessonRows.ts";
import { ReportCardDialog } from "./ReportCardDialog.tsx";

/**
 * "See your report card" for a milestone just passed (GI6): its card is made on asking, and shown. With
 * `onReadLesson`, each concept's name on it opens its latest finished lesson (GI6h), as on the roadmap.
 */
export function ReportCardButton({ slug, milestoneId, onReadLesson }: { slug: string; milestoneId: string; onReadLesson?: (sessionId: string) => void }) {
  const [open, setOpen] = useState<StoredReportCard | null>(null);
  const [lastLesson, setLastLesson] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const show = () => {
    setError(null);
    // The lessons only make the names links: read with the card, so it opens with them, and shown without them if
    // they can't be read.
    const lessons = onReadLesson
      ? api.getFinishedLessons(slug).then((r) => latestLessons(r.lessons), () => new Map<string, string>())
      : Promise.resolve(new Map<string, string>());
    Promise.all([api.listReportCards(slug), lessons])
      .then(([cards, latest]) => {
        const card = cards.find((c) => c.milestoneId === milestoneId && c.current);
        setLastLesson(latest);
        if (card) setOpen(card);
        else setError("Its report card isn't ready yet.");
      })
      .catch((e: Error) => setError(e.message));
  };
  const lessons = onReadLesson
    ? {
        lessons: {
          of: (conceptId: string) => lastLesson.get(conceptId),
          open: (sessionId: string) => {
            setOpen(null);
            onReadLesson(sessionId);
          },
        },
      }
    : {};
  return (
    <>
      <button type="button" className="btn secondary" onClick={show}>See your report card</button>
      {error && <span className="error-text">{error}</span>}
      {open && <ReportCardDialog slug={slug} stored={open} onClose={() => setOpen(null)} {...lessons} />}
    </>
  );
}
