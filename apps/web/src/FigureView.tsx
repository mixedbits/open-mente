import { renderFigure, type RenderResult } from "figurefactory";
import { mount, type Player } from "figurefactory/mount";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LuMaximize2 } from "react-icons/lu";
import { figureId, figureStill, svgDataUrl, tooLong } from "./figureBlock.ts";
import { FigureFailed } from "./FigureFailed.tsx";
import { showModalFrom, sketchDialogEvents } from "./SketchFigure.tsx";
import { useColorScheme } from "./useColorScheme.ts";

/**
 * A figure (FE4, D161, D162): a `figure` block's JSON spec, drawn by FigureFactory and shown by its player, which
 * plays its steps and lets a 3D one be turned by dragging. Loaded with the first figure shown: the engine is large.
 * Nothing of the spec becomes markup but what the engine wrote, and the player takes only the engine's own result:
 * it reads the SVG as XML and refuses it whole if anything in it is not what the engine writes. The engine's messages
 * are shown as text.
 */

/** The widest a figure is laid out to in a text, and the narrowest (under 560 an illustration's labels go in a key). */
const WIDEST = 860;
const NARROWEST = 320;


function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The width to lay a figure out to, from the room it has (0 before layout, and in tests: the widest). */
export function widthFor(room: number): number {
  if (room <= 0) return WIDEST;
  return Math.max(NARROWEST, Math.min(WIDEST, Math.floor(room)));
}

/** A figure block in a text: drawn and set playing, with Expand. */
export default function FigureView({ block }: { block: string }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const over = tooLong(block);
  if (over) return <FigureFailed reason={over} />;
  return (
    <>
      <PlayingFigure block={block} onExpand={setOpener} />
      {opener && <FigureDialog block={block} opener={opener} onClose={() => setOpener(null)} />}
    </>
  );
}

/** Where the figure is among its steps: before the first, or the step showing. */
export function stepLabel(step: number, steps: number): string {
  return step <= 0 ? `Start · ${steps} steps` : `Step ${step} of ${steps}`;
}

/** What the player says about where it is: the step (from 1; 0 before the first) and its caption. */
interface At {
  step: number;
  caption: string;
}

/**
 * A figure drawn by the engine and mounted by its player, with the app's own Back, Next, Replay and Expand under it.
 * `wide`: the room it has, when known (the dialog); else it is measured.
 */
function PlayingFigure({ block, onExpand, wide }: { block: string; onExpand?: (opener: HTMLElement) => void; wide?: number }) {
  const theme = useColorScheme();
  const id = figureId(useId());
  const frame = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const [room, setRoom] = useState(wide ?? 0);
  const [reduced] = useState(prefersReducedMotion);
  const [refused, setRefused] = useState(false);
  // The room it has, once laid out: it is drawn to that width.
  useLayoutEffect(() => {
    if (wide === undefined) setRoom(frame.current?.clientWidth ?? 0);
  }, [wide]);
  const width = widthFor(room);
  const result: RenderResult = useMemo(() => renderFigure(block.trim(), { theme, id, maxWidth: width }), [block, theme, id, width]);
  // Its steps, from the timeline the engine made; before the player starts, it stands as after the last.
  const timeline = result.ok ? (result.timeline?.steps ?? []) : [];
  const steps = timeline.length;
  const [at, setAt] = useState<At>(() => ({ step: steps, caption: timeline[steps - 1]?.c ?? "" }));
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !result.ok) return;
    setRefused(false);
    const mounted = mount(el, result, { controls: false, onStep: (step, caption) => setAt({ step, caption }) });
    if (!mounted) return setRefused(true);
    player.current = mounted;
    setAt((now) => ({ ...now, step: mounted.step }));
    return () => {
      mounted.destroy();
      player.current = null;
    };
  }, [result]);
  if (!result.ok) return <FigureFailed reason={result.errors[0]} />;
  if (refused) return <FigureFailed />;
  const turns = result.view !== undefined;
  const showReplay = steps > 0 && !reduced;
  return (
    <figure ref={frame} className="figure-block">
      <div ref={host} className="figure-picture" />
      {(steps > 0 || onExpand) && (
        <div className="sketch-controls">
          {steps > 0 && (
            <button type="button" onClick={() => player.current?.back()} disabled={at.step <= 0}>
              Back
            </button>
          )}
          {steps > 0 && <span className="muted">{stepLabel(at.step, steps)}</span>}
          {steps > 0 && (
            <button type="button" onClick={() => player.current?.next()} disabled={at.step >= steps}>
              Next
            </button>
          )}
          {showReplay && (
            <button type="button" onClick={() => player.current?.replay()}>
              Replay
            </button>
          )}
          {onExpand && (
            <button type="button" className="sketch-expand" aria-haspopup="dialog" onClick={(e) => onExpand(e.currentTarget)}>
              <LuMaximize2 aria-hidden="true" /> Expand
            </button>
          )}
        </div>
      )}
      {at.caption && <figcaption aria-live="polite">{at.caption}</figcaption>}
      {turns && <p className="hint muted">Drag the picture to turn it.</p>}
    </figure>
  );
}

/** The widest a figure is drawn in the dialog: the window, less the dialog's margins and padding. */
function dialogRoom(): number {
  return typeof window === "undefined" ? WIDEST : Math.min(1600, window.innerWidth - 96);
}

/**
 * A figure large, in the same dialog as a sketch's Expand (SK8): drawn again to the window's width, still playing,
 * with its steps and Replay. Named by the figure's title. Esc and a click on the backdrop close it; focus goes back
 * to what opened it.
 */
export function FigureDialog({ block, name, opener, onClose }: { block: string; name?: string; opener: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  const events = useMemo(() => sketchDialogEvents(() => closing.current()), []);
  const titleId = useId();
  const title = useMemo(() => name ?? titleOf(block), [block, name]);
  useEffect(() => {
    if (!ref.current) return;
    return showModalFrom(ref.current, opener);
  }, []);
  return (
    <dialog ref={ref} className="sketch-dialog figure-dialog" aria-labelledby={titleId} {...events}>
      <div className="sketch-dialog-body">
        <div className="head-row">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <DialogFigure block={block} />
      </div>
    </dialog>
  );
}

/** The figure in the dialog, or why it can't be drawn. */
function DialogFigure({ block }: { block: string }) {
  const over = tooLong(block);
  if (over) return <FigureFailed reason={over} />;
  return <PlayingFigure block={block} wide={dialogRoom()} />;
}

/** A figure's name for its dialog: what the engine calls it (its title, or its kind), or "A figure". */
function titleOf(block: string): string {
  const still = figureStill(renderFigure, block, { theme: "light", maxWidth: NARROWEST });
  if (!still.ok) return "A figure";
  const name = still.alt.replace(/\.$/, "");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * A figure as it ends, as an image, drawn here: on the phone, for one the computer didn't send drawn. An image runs
 * nothing, so nothing of it can act in the page.
 */
export function StillFigure({ block }: { block: string }) {
  const theme = useColorScheme();
  const still = useMemo(() => figureStill(renderFigure, block, { theme, maxWidth: 480 }), [block, theme]);
  if (!still.ok) return <FigureFailed reason={still.error} />;
  return <img className="drawing figure-still" src={svgDataUrl(still.svg)} width={still.width} height={still.height} alt={still.alt} />;
}
