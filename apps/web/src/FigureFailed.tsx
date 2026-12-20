import { FIGURE_FAILED } from "./figureBlock.ts";

/** The quiet note shown for a figure that couldn't be drawn (FE4), with the engine's reason as text, never markup. */
export function FigureFailed({ reason }: { reason?: string | undefined }) {
  return (
    <p className="figure-failed muted">
      {FIGURE_FAILED}
      {reason && <span className="figure-failed-reason">{` ${reason}`}</span>}
    </p>
  );
}
