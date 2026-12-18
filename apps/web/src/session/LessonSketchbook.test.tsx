import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../api.ts";
import { replyWithSketch, TutorDrawer, type TutorMessage } from "../TutorDrawer.tsx";
import { SketchbookDrawer } from "./drawers.tsx";
import { LessonRail } from "./LessonRail.tsx";

// SK13: the sketches the lesson's tutor drew, in the lesson's own Sketchbook.

const CYCLE = 'title: The water cycle\nsea = rect "Sea"\ncloud = rect "Cloud"\nsea -> cloud';

const rail = (extra: Partial<Parameters<typeof LessonRail>[0]>) =>
  renderToStaticMarkup(<LessonRail tools notebookId={1} worksheet={false} tutorOpen={false} notesOpen={false} graphOpen={false} onTutor={() => {}} onNotes={() => {}} onGraph={() => {}} onWorksheet={() => {}} {...extra} />);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the lesson's Sketchbook (SK13)", () => {
  it("is in the lesson's strip beside the tutor, pressed while open; not where the page has none", () => {
    expect(rail({ onSketchbook: () => {} })).toContain('<button type="button" class="" aria-pressed="false">');
    expect(rail({ onSketchbook: () => {} })).toContain("<span>Sketchbook</span>");
    expect(rail({ onSketchbook: () => {}, sketchbookOpen: true })).toMatch(/class="active" aria-pressed="true">[^]*?<span>Sketchbook<\/span>/);
    expect(rail({})).not.toContain("Sketchbook");
    // Not while only the notes are offered (a lesson not under way).
    expect(rail({ tools: false, onSketchbook: () => {} })).not.toContain("Sketchbook");
  });

  it("is a panel named Sketchbook, read for this lesson only", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      seen.push(path);
      return new Response(JSON.stringify({ sketches: [], older: 0 }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const html = renderToStaticMarkup(<SketchbookDrawer slug="earth" sessionId="s 1" onClose={() => {}} onGoToReply={() => {}} />);
    expect(html).toContain('<aside class="tutor notes-drawer" aria-label="Sketchbook">');
    expect(html).toContain("<h2>Sketchbook</h2>");
    await api.getSketchbook("earth", "s 1");
    await api.getSketchbook("earth");
    expect(seen).toEqual(["/api/goals/earth/sketches?session=s%201", "/api/goals/earth/sketches"]);
  });

  it("a reply's sketch is drawn in the lesson's tutor with Expand, and the reply can be kept in the notebook", () => {
    const initial: TutorMessage[] = [
      { role: "user", text: "draw the water cycle", ts: "" },
      { role: "assistant", text: "Here.\n\n```sketch\n" + CYCLE + "\n```", ts: "" },
    ];
    const html = renderToStaticMarkup(
      <TutorDrawer initial={initial} send={async () => {}} slug="earth" onGoalStarted={() => {}} onOpenGoal={() => {}} open onClose={() => {}} quote={null} onClearQuote={() => {}} onRestoreQuote={() => {}} onKeep={async () => {}} />,
    );
    expect(html).toContain('class="sketch-expand" aria-haspopup="dialog"');
    expect(html).toContain("<svg");
    expect(html).toContain("Keep in notebook");
    expect(html).toContain('data-message="1"');
  });

  it("goes back to the reply the sketch was drawn in: by its id, else the reply holding that very sketch, saved when it was", () => {
    const fenced = (lines: string) => "```sketch\n" + lines + "\n```";
    const longer = `${CYCLE}\nrain = rect "Rain"`;
    const messages: TutorMessage[] = [
      { id: 1, role: "user", text: "draw the water cycle", ts: "t1" },
      { id: 2, role: "assistant", text: `Here.\n\n${fenced(CYCLE)}`, ts: "t1" },
      { id: 3, role: "user", text: "add the rain", ts: "t2" },
      // A later reply that extends the sketch holds its text too: it isn't the one the sketch was drawn in.
      { id: 4, role: "assistant", text: `With rain.\n\n${fenced(longer)}`, ts: "t2" },
      { role: "user", text: "again", ts: "" },
      { role: "assistant", text: `Here.\n\n${fenced(CYCLE)}`, ts: "" },
    ];
    expect(replyWithSketch(messages, { messageId: 2, block: CYCLE, at: "t1" })).toBe(1);
    expect(replyWithSketch(messages, { messageId: 4, block: longer, at: "t2" })).toBe(3);
    // No reply with its id (asked on this page): the one holding it whole, saved when it was, else the latest.
    expect(replyWithSketch(messages, { messageId: 99, block: CYCLE, at: "t1" })).toBe(1);
    expect(replyWithSketch(messages, { messageId: 99, block: CYCLE, at: "t9" })).toBe(5);
    expect(replyWithSketch(messages, { messageId: 99, block: 'a = rect "Gone"', at: "t1" })).toBe(-1);
  });

});
