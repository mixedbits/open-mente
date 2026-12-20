import type { TextPart } from "@openmente/sketch/fences";
import { lazy, Suspense, useContext } from "react";
import { tooLong } from "./figureBlock.ts";
import { FigureFailed } from "./FigureFailed.tsx";
import { GivenSketches, SketchStillImage } from "./SketchFigure.tsx";

/**
 * A `figure` block in a text (FE4): FigureFactory's engine and player are loaded with the first one shown, as the
 * plotting library is for a graph. On the phone, the figure comes drawn as a still with the question, as a sketch does.
 */
const FigureView = lazy(() => import("./FigureView.tsx"));

/** On the phone, in place of a figure the computer didn't send drawn (too large to send, or one it couldn't draw). */
export const FIGURE_ON_COMPUTER = "This figure is shown on the computer.";

/** What stands in a figure's place while the engine loads: room for it, and nothing of the spec. */
const loading = <div className="figure-loading" aria-hidden="true" />;

export function FigureBlock({ block }: { block: string }) {
  const given = useContext(GivenSketches);
  const drawn = given?.get(block);
  if (drawn) return <SketchStillImage drawn={drawn} className="figure-still" />;
  // On the phone (stills given) the engine isn't loaded: one not sent drawn is shown on the computer.
  if (given) return <p className="figure-failed muted">{FIGURE_ON_COMPUTER}</p>;
  const over = tooLong(block);
  if (over) return <FigureFailed reason={over} />;
  return (
    <Suspense fallback={loading}>
      <FigureView key={block} block={block} />
    </Suspense>
  );
}

/** The figure under a research tutor's reply (FE4), when it drew one. */
export function ReplyFigure({ figure }: { figure: string | null | undefined }) {
  if (!figure) return null;
  return <FigureBlock block={figure} />;
}

/** What a figure's card says while the tutor draws it and then looks at it (D166). */
export const FIGURE_STAGES = { drawing: "Drawing the figure…", checking: "Checking the drawing…" } as const;
export type FigureStage = keyof typeof FIGURE_STAGES;

/**
 * The stage a `figure-status` block names, as the gateway puts one in a streamed reply where its figure will be; null
 * for any other part (and for such a block naming anything else, which is shown as written).
 */
export function figureStage(part: TextPart): FigureStage | null {
  if (part.kind !== "fence" || !part.line || part.lang !== "figure-status") return null;
  const stage = part.body.trim();
  if (stage === "drawing" || stage === "checking") return stage;
  return null;
}

/** The card where a tutor's figure will appear, while it is drawn or checked. */
export function FigureStatus({ stage }: { stage: FigureStage }) {
  return (
    <div className="figure-loading figure-status" role="status">
      <span className="spinner" aria-hidden="true" />
      <span className="muted">{FIGURE_STAGES[stage]}</span>
    </div>
  );
}
