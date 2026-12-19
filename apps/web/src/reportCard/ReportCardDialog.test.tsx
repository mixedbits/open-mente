import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConceptReport, StoredReportCard } from "../api.ts";
import { ReportCardDialog } from "./ReportCardDialog.tsx";

// The dialog's frame: its title and what is in it, as plain markup.
vi.mock("../Modal.tsx", () => ({
  Modal: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div>
      <h2>{title}</h2>
      {children}
    </div>
  ),
}));

const concept = (more: Partial<ConceptReport>): ConceptReport => ({
  id: "c",
  title: "Limits",
  level: "proficient",
  score: 0.84,
  next: null,
  placed: false,
  objectives: [],
  mixUpsFixed: [],
  mixUpsOpen: [],
  slips: 0,
  lessons: 1,
  practice: 4,
  minutes: 25,
  history: { points: [], changes: [] },
  ...more,
});
const stored = (concepts: ConceptReport[]): StoredReportCard => ({
  milestoneId: "m1",
  current: true,
  card: { milestoneTitle: "Derivatives", goalStatement: "Calculus", learnerName: "Maya", passedAt: "2026-12-19T12:00:00Z", passedBy: "checkpoint", checkpoint: { score: 0.83, concepts: [], missed: [] }, concepts },
});
const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the report card on screen (GI6f)", () => {
  it("leads with the rating, warns of what slipped with a way to review it, and rates each concept with its direction and next step", () => {
    const html = renderToStaticMarkup(
      <ReportCardDialog slug="g" stored={stored([concept({ id: "a", title: "Continuity", level: "mastered", score: 0.69 }), concept({ id: "b", title: "Extrema", score: 0.96 })])} onClose={noop} onReview={noop} />,
    );
    const said = text(html);
    expect(said).toMatch(/Shaky Passed, but something below needs attention\. Checkpoint 83% · 1 mastered · 1 proficient · 1 slipping/);
    expect(said).toMatch(/⚠ Continuity is slipping: your recent answers are at 69%\. A short review keeps it mastered\. Review it/);
    expect(said).toMatch(/Concept Rating Direction Next/);
    expect(said).toMatch(/Continuity ●●● Mastered slipping 69% Review it: a few good answers/);
    expect(said).toMatch(/Extrema ●●○ Proficient 96% Practise it/);
    expect(said).not.toMatch(/Objectives/);
  });

  it("has no warning when nothing slipped, and no review button where practice can't be opened", () => {
    expect(text(renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({})])} onClose={noop} />))).not.toMatch(/slipping/);
    const slipped = renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({ score: 0.7 })])} onClose={noop} />);
    expect(text(slipped)).toMatch(/Limits is slipping/);
    expect(slipped).not.toMatch(/>Review it</);
  });
});
