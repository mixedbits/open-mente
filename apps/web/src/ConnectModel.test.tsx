import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SetupState } from "./api.ts";
import { ConnectModel } from "./ConnectModel.tsx";
import { GoalForm } from "./GoalForm.tsx";

const provider = (id: string, kind: "api-key" | "local") => ({ id, label: id, kind, blurb: "", baseUrl: "http://x", hasKey: false, suggested: [] });
const state: SetupState = { configured: false, primary: null, fallbacks: [], providers: [provider("Ollama", "local"), provider("Anthropic", "api-key"), provider("OpenAI", "api-key")] };

describe("the first run", () => {
  it("offers an online AI first and one on this computer after it, each with what it means", () => {
    const html = renderToStaticMarkup(<ConnectModel state={state} onSaved={() => {}} onKept={() => {}} />);
    expect(html).toMatch(/OpenMente is free\..*An online AI.*Suggested.*You pay the company for what you use.*Anthropic.*OpenAI.*One on this computer.*noticeably weaker.*Ollama/s);
    expect(html).toContain("Choose one above.");
    // Who has chosen already isn't told what to choose.
    expect(renderToStaticMarkup(<ConnectModel state={{ ...state, configured: true }} onSaved={() => {}} onKept={() => {}} />)).not.toContain("Suggested");
  });

  it("asks a new goal for little, with the rest closed and named", () => {
    const html = renderToStaticMarkup(<GoalForm first weeklyHours={3} onCreated={() => {}} />);
    const [asked, more] = html.split("<details");
    for (const field of ["Your goal", "Understand derivatives and the chain rule", "Where you&#x27;re starting", "Hours per week"]) expect(asked).toContain(field);
    for (const field of ["Kind of goal", "Upload a PDF", "goal-deadline", "Teach this at", "How good you want to get", "How your tutor works"]) {
      expect(asked).not.toContain(field);
      expect(more).toContain(field);
    }
    expect(more).toMatch(/^ class="advanced more-options"><summary>More options.*textbook or syllabus/s);
  });
});
