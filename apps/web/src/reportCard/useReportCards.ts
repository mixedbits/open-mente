import { useEffect, useState } from "react";
import * as api from "../api.ts";
import type { GoalSummary, StoredReportCard } from "../api.ts";

/** The goal's report cards (GI6), read again whenever the goal's page is (a milestone may have been passed since). */
export function useReportCards(slug: string, summary: GoalSummary): StoredReportCard[] {
  const [cards, setCards] = useState<StoredReportCard[]>([]);
  const passed = summary.milestones.map((m) => m.passedAt ?? "").join(",");
  useEffect(() => {
    let live = true;
    api
      .listReportCards(slug)
      .then((c) => live && setCards(c))
      .catch(() => live && setCards([]));
    return () => {
      live = false;
    };
  }, [slug, passed]);
  return cards;
}
