import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeometryPicture, GivenFigures, MathText } from "./MathText.tsx";
import { askFigure, figureAt, figureMover, FigureView, nudged, settle, type FigureDrawing, type Movable, type Moves } from "./MovingFigure.tsx";

const DRAWN: FigureDrawing = { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', width: 400, height: 300, alt: "A figure: a triangle ABC." };
const MOVABLE: Movable = {
  frame: [0, 0, 4, 3],
  x0: 40,
  y0: 260,
  scale: 80,
  step: 0.1,
  points: [
    { name: "A", at: [0, 0], page: [40, 260] },
    { name: "B", at: [4, 0], page: [360, 260] },
    { name: "C", at: [0, 3], page: [40, 20] },
  ],
};
const view = (moves: Moves, drawnMoves: Moves = moves, cantDraw = false) =>
  renderToStaticMarkup(<FigureView drawn={DRAWN} movable={MOVABLE} moves={moves} drawnMoves={drawnMoves} cantDraw={cantDraw} onPlace={() => {}} onReset={() => {}} />);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a figure to move (GM4)", () => {
  it("puts a focusable handle on each free point, named with where it is", () => {
    const html = view({});
    expect(html.match(/<button type="button" class="figure-handle"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Point A at (0, 0)"');
    expect(html).toContain('aria-label="Point C at (0, 3)"');
    // Over the point on the picture, as a share of it, so it stays there when the picture is scaled down.
    expect(html).toContain("left:90%;top:86.66666666666667%");
    expect(html).not.toContain("Moved:");
  });

  it("once moved, shows the point where it went and says the figure is measured, with Reset", () => {
    const html = view({ B: [3, 1.5] });
    expect(html).toContain('aria-label="Point B at (3, 1.5)"');
    expect(html).toContain("Moved: lengths and angles shown are measured.");
    expect(html).toMatch(/<button type="button" class="link">Reset<\/button>/);
    // Said only once the figure shown is drawn moved, and not for a point put back where it was written.
    expect(view({ B: [3, 1.5] }, {})).not.toContain("Moved:");
    expect(view({ B: [4, 0] })).not.toContain("Moved:");
    expect(view({}, {}, true)).toContain("Can&#x27;t draw it there.");
    expect(view({})).not.toContain("draw it there");
  });

  it("moves a point a step with the arrow keys, on the grid and inside the frame", () => {
    expect(nudged([2, 1], "ArrowRight", 0.1, MOVABLE.frame)).toEqual([2.1, 1]);
    expect(nudged([2, 1], "ArrowUp", 0.1, MOVABLE.frame)).toEqual([2, 1.1]);
    expect(nudged([2, 1], "ArrowDown", 0.5, MOVABLE.frame)).toEqual([2, 0.5]);
    expect(nudged([0, 1], "ArrowLeft", 0.1, MOVABLE.frame)).toEqual([0, 1]);
    expect(nudged([2, 1], "Enter", 0.1, MOVABLE.frame)).toBeNull();
    // A point written off the grid moves one step from where it is, not onto the grid.
    expect(nudged([1.37, 2.04], "ArrowRight", 0.5, MOVABLE.frame)).toEqual([1.9, 2]);
    expect(nudged([1.333, 1], "ArrowRight", 0.05, MOVABLE.frame)).toEqual([1.38, 1]);
    expect(settle([1.2345, 2.96], 0.5, MOVABLE.frame)).toEqual([1, 3]);
    expect(settle([9, -9], 0.1, MOVABLE.frame)).toEqual([4, 0]);
  });

  it("reads where the pointer is in the figure, on a picture shown smaller than drawn", () => {
    const box = { left: 100, top: 50, width: 200, height: 150 };
    // Half size: the page's (360, 260) is shown at (100 + 180, 50 + 130).
    const at = figureAt([280, 180], box, DRAWN, MOVABLE);
    expect(at[0]).toBeCloseTo(4);
    expect(at[1]).toBeCloseTo(0);
  });

  it("asks the gateway with the points moved and the frame kept", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      fetched.push(url);
      return Promise.resolve(new Response(JSON.stringify({ drawing: DRAWN }), { status: 200 }));
    });
    expect((await askFigure("A = (0, 0)", { A: [1.5, -2], B1: [0, 0.1] }, [-0.5, -1, 4.5, 3])).drawing).toEqual(DRAWN);
    const q = new URL(fetched[0]!, "http://localhost").searchParams;
    expect(q.get("block")).toBe("A = (0, 0)");
    expect(q.get("points")).toBe("A:1.5,-2;B1:0,0.1");
    expect(q.get("frame")).toBe("-0.5,-1,4.5,3");
  });

  it("while dragging, sends one request at a time and only the latest moves, and Reset drops what is out", async () => {
    vi.useFakeTimers();
    const asked: Moves[] = [];
    const answers: ((d: { drawing: FigureDrawing }) => void)[] = [];
    const shown: string[] = [];
    const mover = figureMover(
      (moves) => {
        asked.push(moves);
        return new Promise((resolve) => answers.push(resolve));
      },
      (d) => shown.push(d.alt),
      () => shown.push("failed"),
      40,
    );
    // A burst of moves while the pointer runs: one request, for where it rested.
    for (let x = 1; x <= 5; x++) mover.move({ A: [x / 10, 0] });
    await vi.advanceTimersByTimeAsync(40);
    expect(asked).toEqual([{ A: [0.5, 0] }]);
    // More moves while it is out wait; only the last of them is sent, once it is answered.
    mover.move({ A: [0.6, 0] });
    mover.move({ A: [0.7, 0] });
    await vi.advanceTimersByTimeAsync(40);
    expect(asked).toHaveLength(1);
    answers[0]!({ drawing: { ...DRAWN, alt: "first" } });
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toEqual(["first"]);
    expect(asked).toEqual([{ A: [0.5, 0] }, { A: [0.7, 0] }]);
    // Reset while that one is out: its answer isn't shown, and nothing more is sent.
    mover.stop();
    answers[1]!({ drawing: { ...DRAWN, alt: "late" } });
    await vi.advanceTimersByTimeAsync(100);
    expect(shown).toEqual(["first"]);
    expect(asked).toHaveLength(2);
  });

  it("says when a place can't be drawn, with the moves last drawn kept, once no newer moves wait", async () => {
    vi.useFakeTimers();
    const drawnFor: Moves[] = [];
    let failures = 0;
    let answerLate: (r: { drawing: FigureDrawing | null }) => void = () => {};
    const answers: (() => Promise<{ drawing: FigureDrawing | null }>)[] = [
      () => Promise.resolve({ drawing: DRAWN }),
      () => Promise.resolve({ drawing: null }),
      () => Promise.reject(new Error("503")),
      () => new Promise((resolve) => (answerLate = resolve)),
      () => Promise.resolve({ drawing: DRAWN }),
    ];
    const mover = figureMover(() => answers.shift()!(), (_d, moves) => drawnFor.push(moves), () => failures++, 10);
    mover.move({ D: [3, 3] });
    await vi.advanceTimersByTimeAsync(10);
    expect(drawnFor).toEqual([{ D: [3, 3] }]);
    // Nothing to draw (parallel lines that no longer meet), then no answer: each time, the figure stays as drawn.
    mover.move({ D: [4, 0.01] });
    await vi.advanceTimersByTimeAsync(10);
    expect(failures).toBe(1);
    mover.move({ D: [4, 0.02] });
    await vi.advanceTimersByTimeAsync(10);
    expect(failures).toBe(2);
    expect(drawnFor).toHaveLength(1);
    // A failure with newer moves already waiting isn't told: the newer ones are sent, and drawn.
    mover.move({ D: [4, 0.03] });
    await vi.advanceTimersByTimeAsync(10);
    mover.move({ D: [3, 2] });
    answerLate({ drawing: null });
    await vi.advanceTimersByTimeAsync(20);
    expect(failures).toBe(2);
    expect(drawnFor).toEqual([{ D: [3, 3] }, { D: [3, 2] }]);
  });

  it("is a still picture unless the text asks for it to move, as a problem's text doesn't", () => {
    const still = renderToStaticMarkup(<GeometryPicture block="A = (0, 0)" drawing={DRAWN} movable={null} />);
    expect(still).toContain('<img class="drawing geometry"');
    expect(still).not.toContain("figure-handle");
    expect(renderToStaticMarkup(<GeometryPicture block="A = (0, 0)" drawing={DRAWN} movable={MOVABLE} />)).toContain("figure-handle");
    // MathText asks for it only when told to: off by default, so a problem's or a check's figure stays still.
    const block = "Find x.\n\n```geometry\nA = (0, 0)\nB = (4, 0)\nC = (0, 3)\npolygon A B C\n```";
    expect(renderToStaticMarkup(<MathText text={block} />)).not.toContain("figure-handle");
    // A figure drawn ahead (the phone) is a picture, even where the text could move one.
    const given = new Map([["A = (0, 0)\nB = (4, 0)\nC = (0, 3)\npolygon A B C", DRAWN]]);
    const phone = renderToStaticMarkup(<GivenFigures.Provider value={given}><MathText text={block} movable /></GivenFigures.Provider>);
    expect(phone).toContain('<img class="drawing geometry"');
    expect(phone).not.toContain("figure-handle");
  });
});
