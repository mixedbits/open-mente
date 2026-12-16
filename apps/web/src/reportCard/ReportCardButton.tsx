import { useState } from "react";
import * as api from "../api.ts";
import type { StoredReportCard } from "../api.ts";
import { ReportCardDialog } from "./ReportCardDialog.tsx";

/** "See your report card" for a milestone just passed (GI6): its card is made on asking, and shown. */
export function ReportCardButton({ slug, milestoneId }: { slug: string; milestoneId: string }) {
  const [open, setOpen] = useState<StoredReportCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = () => {
    setError(null);
    api
      .listReportCards(slug)
      .then((cards) => {
        const card = cards.find((c) => c.milestoneId === milestoneId && c.current);
        if (card) setOpen(card);
        else setError("Its report card isn't ready yet.");
      })
      .catch((e: Error) => setError(e.message));
  };
  return (
    <>
      <button type="button" className="btn secondary" onClick={show}>See your report card</button>
      {error && <span className="error-text">{error}</span>}
      {open && <ReportCardDialog card={open.card} current={open.current} onClose={() => setOpen(null)} />}
    </>
  );
}
