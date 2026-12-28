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
  it("can be recalibrated on its front when it is the current card, for free; an earlier card can't", () => {
    const html = renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({})])} onClose={noop} />);
    expect(html).toContain(">Recalibrate</button>");
    expect(html).toContain("Free: no model is called.");
    const earlier = renderToStaticMarkup(<ReportCardDialog slug="g" stored={{ ...stored([concept({})]), current: false }} onClose={noop} />);
    expect(earlier).not.toContain("Recalibrate");
  });

  it("leads with the rating, warns of what slipped with a way to review it, and rates each concept with its direction and next step", () => {
    const html = renderToStaticMarkup(
      <ReportCardDialog slug="g" stored={stored([concept({ id: "a", title: "Continuity", level: "mastered", score: 0.69 }), concept({ id: "b", title: "Extrema", score: 0.96 })])} onClose={noop} review={{ can: (id) => id === "a", open: noop }} />,
    );
    const said = text(html);
    expect(said).toMatch(/Shaky Passed, but something below needs attention\. Checkpoint 83% · 1 mastered · 1 proficient · 1 slipping/);
    expect(said).toMatch(/⚠ Continuity is slipping: by the pass, your score was at 69%\. A short review keeps it mastered\. Review it now/);
    expect(said).toMatch(/Concept Rating Direction Next/);
    expect(said).toMatch(/Continuity ●●● Mastered slipping 69% Review it: good answers/);
    expect(said).toMatch(/Extrema ●●○ Proficient 96% Practice it/);
    expect(said).not.toMatch(/Objectives/);
  });

  it("offers no review for a concept this roadmap can't practice, nor on a card from before a roadmap change", () => {
    const slipped = stored([concept({ id: "b", score: 0.7 })]);
    expect(renderToStaticMarkup(<ReportCardDialog slug="g" stored={slipped} onClose={noop} review={{ can: () => false, open: noop }} />)).not.toMatch(/Review it now/);
    const earlier = { ...stored([concept({ id: "a", score: 0.7 })]), current: false };
    expect(renderToStaticMarkup(<ReportCardDialog slug="g" stored={earlier} onClose={noop} review={{ can: () => true, open: noop }} />)).not.toMatch(/Review it now/);
  });

  it("has no warning when nothing slipped, and no review button where practice can't be opened", () => {
    expect(text(renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({})])} onClose={noop} />))).not.toMatch(/is slipping:/);
    const slipped = renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({ score: 0.7 })])} onClose={noop} />);
    expect(text(slipped)).toMatch(/Limits is slipping/);
    expect(slipped).not.toMatch(/Review it now/);
  });

  it("shows the tutor's comment: what went well and what to practice, and says no model is called", () => {
    const html = renderToStaticMarkup(<ReportCardDialog slug="g" stored={stored([concept({})])} onClose={noop} />);
    const said = text(html);
    expect(said).toMatch(/Tutor(?:&#x27;|')s comment What went well: Limits proficient\. What to practice: Limits: practice it\./);
    expect(said).toContain("Written from what is recorded on the card; no model is called.");
  });

  it("links each concept's name to its latest lesson, in the table and after a missed question; plain text without one", () => {
    const card = stored([concept({ id: "a", title: "Continuity" }), concept({ id: "b", title: "Extrema" })]);
    card.card.checkpoint = { score: 0.83, concepts: [], missed: [{ concept: "Continuity", question: "Is it continuous?" }] };
    const html = renderToStaticMarkup(<ReportCardDialog slug="g" stored={card} onClose={noop} lessons={{ of: (id) => (id === "a" ? "s1" : undefined), open: noop }} />);
    const links = [...html.matchAll(/<button[^>]*concept-lesson[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]!).trim());
    expect(links).toEqual(["Continuity", "Continuity"]);
    // Two concepts with one title: the missed question's isn't linked, as it can't say which.
    const twins = stored([concept({ id: "a", title: "Limits" }), concept({ id: "b", title: "Limits" })]);
    twins.card.checkpoint = { score: 0.83, concepts: [], missed: [{ concept: "Limits", question: "Q" }] };
    const twinHtml = renderToStaticMarkup(<ReportCardDialog slug="g" stored={twins} onClose={noop} lessons={{ of: () => "s1", open: noop }} />);
    expect(twinHtml.match(/concept-lesson/g)).toHaveLength(2);
    // Opened from where lessons can't be read: names only.
    expect(renderToStaticMarkup(<ReportCardDialog slug="g" stored={card} onClose={noop} />)).not.toMatch(/concept-lesson/);
  });
});
