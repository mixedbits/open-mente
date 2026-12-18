import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Estimate } from "./api.ts";
import { SourcesButton } from "./SpaceTutor.tsx";

// Short answers, with **Sources** under each to ask where the document says it (RT7).
describe("the Sources button under an answer", () => {
  const estimate: Estimate = { tokens: [800, 2400], costUsd: [0.001, 0.004], unpriced: [], free: [], calibrated: false, models: { tutor: "anthropic/model" } };

  it("shows what finding the sources costs, with the tokens on hover", () => {
    const html = renderToStaticMarkup(<SourcesButton estimate={estimate} finding={false} disabled={false} onFind={() => {}} />);
    expect(html).toContain(">Sources<");
    expect(html).toContain("≈ $");
    expect(html).toContain(`title="~800–2.4k tokens with anthropic/model"`);
  });

  it("says it is finding them while it does", () => {
    expect(renderToStaticMarkup(<SourcesButton estimate={estimate} finding disabled onFind={() => {}} />)).toContain("Finding sources…");
  });
});
