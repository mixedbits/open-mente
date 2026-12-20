import { lazy, Suspense, useContext } from "react";
import { tooLong } from "./figureBlock.ts";
import { FigureFailed } from "./FigureFailed.tsx";
import { GivenSketches, SketchStillImage } from "./SketchFigure.tsx";

/**
 * A `figure` block in a text (FE4): FigureFactory's engine and player are loaded with the first one shown, as the
 * plotting library is for a graph. On the phone, the figure comes drawn as a still with the question, as a sketch does.
 */
const FigureView = lazy(() => import("./FigureView.tsx"));
const StillFigure = lazy(() => import("./FigureView.tsx").then((m) => ({ default: m.StillFigure })));

/** What stands in a figure's place while the engine loads: room for it, and nothing of the spec. */
const loading = <div className="figure-loading" aria-hidden="true" />;

export function FigureBlock({ block }: { block: string }) {
  const given = useContext(GivenSketches);
  const drawn = given?.get(block);
  if (drawn) return <SketchStillImage drawn={drawn} className="figure-still" />;
  const over = tooLong(block);
  if (over) return <FigureFailed reason={over} />;
  // On the phone (stills given) one not sent drawn is drawn here as a still; in the app it plays.
  const figure = given ? <StillFigure block={block} /> : <FigureView key={block} block={block} />;
  return <Suspense fallback={loading}>{figure}</Suspense>;
}

/** The figure under a research tutor's reply (FE4), when it drew one. */
export function ReplyFigure({ figure }: { figure: string | null | undefined }) {
  if (!figure) return null;
  return <FigureBlock block={figure} />;
}
