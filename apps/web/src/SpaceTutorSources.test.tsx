import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Estimate, SpaceMessage } from "./api.ts";
import { SourcesButton } from "./SpaceTutor.tsx";

// Answers without references, with **Sources** under each to ask where the document says it (RT7).
describe("the Sources button under an answer", () => {
  const estimate: Estimate = { tokens: [800, 2400], costUsd: [0.001, 0.004], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/model" } };
  const sentence = { text: "A buffer cache keeps pages in memory.", quote: null, sourceId: null, title: null, where: null };
  const reply: SpaceMessage = { id: 2, role: "tutor", text: sentence.text, quote: null, sentences: [sentence], dropped: 0, goals: [], artworks: [], cited: false, term: null, termSourceId: null, check: null, createdAt: "2026-12-17T12:00:00.000Z" };
  const button = (over: Partial<Parameters<typeof SourcesButton>[0]> = {}) =>
    renderToStaticMarkup(<SourcesButton reply={reply} estimate={estimate} finding={false} noneFound={false} disabled={false} onFind={() => {}} {...over} />);

  it("shows what finding the sources costs, with the tokens on hover", () => {
    const html = button();
    expect(html).toContain(">Sources<");
    expect(html).toContain("≈ $");
    expect(html).toContain(`title="~800–2.4k tokens with anthropic/model"`);
  });

  it("is only under an answer without sources, and goes once it has them", () => {
    const cited = { ...reply, cited: true, sentences: [{ ...sentence, quote: "keeps pages in memory so that", sourceId: 1, title: "Storage", where: "1 Buffer Cache" }] };
    expect(button({ reply: cited })).toBe("");
  });

  it("says it is finding them while it does, and says so when none were found, keeping the button", () => {
    expect(button({ finding: true })).toContain("Finding sources…");
    const none = button({ noneFound: true });
    expect(none).toContain("No passages in the copy back this answer.");
    expect(none).toContain(">Sources<");
  });
});
