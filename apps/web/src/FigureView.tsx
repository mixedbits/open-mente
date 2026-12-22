import { normalise, renderFigure, type RenderResult } from "figurefactory";
import { mount, type Player } from "figurefactory/mount";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { LuMaximize2 } from "react-icons/lu";
import { figureId, figureName, tooLong } from "./figureBlock.ts";
import { FigureFailed } from "./FigureFailed.tsx";
import { inTurn } from "./figureTurns.ts";
import { showModalFrom, sketchDialogEvents } from "./SketchFigure.tsx";
import { useColorScheme } from "./useColorScheme.ts";
import { useOnScreen, watches } from "./useOnScreen.ts";

/**
 * A figure (FE4, D161, D162): a `figure` block's FigureScript or legacy JSON, drawn by FigureFactory and shown by its player, which
 * plays its steps and lets a 3D one be turned by dragging. Loaded with the first figure shown: the engine is large.
 * Nothing of the spec becomes markup but what the engine wrote, and the player takes only the engine's own result:
 * it reads the SVG as XML and refuses it whole if anything in it is not what the engine writes. The engine's messages
 * are shown as text.
 *
 * Drawing a large figure takes the engine a moment, so a figure is drawn once its width is known, only when it is on
 * screen (or near it), and one figure at a time, each in a task of its own; a change of theme or width redraws only
 * the figures on screen, and the others when they come into view.
 */

/**
 * The widest a figure is laid out to in a text, and the narrowest (D166): 680, as the tutor checks it at, so in the
 * 420 px side panel an illustration's labels stay beside its parts (under 560 they go in a numbered key); the drawing
 * is scaled down to the room it has, and Expand shows it at full size.
 */
const WIDEST = 860;
const NARROWEST = 680;
/** A change of width smaller than this doesn't draw a figure again. */
const WIDTH_STEP = 40;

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
  const [open, setOpen] = useState<{ opener: HTMLElement; name: string } | null>(null);
  const over = tooLong(block);
  if (over) return <FigureFailed reason={over} />;
  return (
    <>
      <PlayingFigure block={block} onExpand={(opener, name) => setOpen({ opener, name })} />
      {/* On the page itself, as a sketch's is. */}
      {open && createPortal(<FigureDialog block={block} name={open.name} opener={open.opener} onClose={() => setOpen(null)} />, document.body)}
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

/** A figure as the engine drew it, and what for: the theme, the width and the block. */
interface Drawn {
  key: string;
  result: RenderResult;
}

/** The room an element has, measured once laid out and again when it changes by a step or more; 0 until then. */
function useRoom(element: RefObject<HTMLElement | null>, known: number | undefined): number {
  const [room, setRoom] = useState(known ?? 0);
  useLayoutEffect(() => {
    const el = element.current;
    if (known !== undefined || !el || !watches()) return;
    const measure = (width: number) => setRoom((was) => (was === 0 || Math.abs(width - was) >= WIDTH_STEP ? width : was));
    measure(el.clientWidth);
    const watch = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [known]);
  return room;
}

/** The picture's classes: still loading, or one turned by dragging (no text selected while dragging it). */
function pictureClass(drawn: boolean, turns: boolean): string {
  if (!drawn) return "figure-picture figure-loading";
  if (turns) return "figure-picture figure-turnable";
  return "figure-picture";
}

/** What a figure's step (or, for one that moves over time, its phase) says, counted from 1. */
function captionAt(result: RenderResult | null, step: number): string {
  if (!result?.ok) return "";
  const loop = result.timeline?.loop;
  if (loop) return loop.ph[step - 1]?.[2] ?? "";
  return result.timeline?.steps[step - 1]?.c ?? "";
}

/**
 * A figure drawn by the engine and mounted by its player, with the app's own Back, Next, Replay and Expand under it;
 * one that moves over time has Play/Pause, and Back and Next walk its phases.
 * `wide`: the room it has, when known (the dialog); else it is measured.
 */
function PlayingFigure({ block, onExpand, wide }: { block: string; onExpand?: (opener: HTMLElement, name: string) => void; wide?: number }) {
  const theme = useColorScheme();
  const id = figureId(useId());
  const frame = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<Player | null>(null);
  const room = useRoom(frame, wide);
  const onScreen = useOnScreen(frame);
  const [reduced] = useState(prefersReducedMotion);
  const width = widthFor(room);
  const key = `${theme}|${width}|${block}`;
  const draw = () => renderFigure(block.trim(), { theme, id, maxWidth: width });
  // Outside a browser (tests) it is drawn at once; in one, when its width is known and it is on screen, in its turn.
  const [drawn, setDrawn] = useState<Drawn | null>(() => (watches() ? null : { key, result: draw() }));
  const measured = room > 0;
  useEffect(() => {
    if (!watches() || !measured || !onScreen || drawn?.key === key) return;
    let live = true;
    inTurn(() => {
      if (live) setDrawn({ key, result: draw() });
    });
    return () => {
      live = false;
    };
  }, [key, measured, onScreen]);
  const result = drawn?.result ?? null;
  // The player refuses what isn't the engine's own drawing: said of that drawing only, so a new one is tried again.
  const [refusedFor, setRefusedFor] = useState<RenderResult | null>(null);
  const loop = result?.ok ? result.timeline?.loop : undefined;
  const timeline = result?.ok ? (result.timeline?.steps ?? []) : [];
  const steps = loop ? loop.ph.length : timeline.length;
  const [at, setAt] = useState<At>(() => ({ step: steps, caption: captionAt(result, steps) }));
  const [playing, setPlaying] = useState(false);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !result?.ok) return;
    const mounted = mount(el, result, { controls: false, onStep: (step, caption) => setAt({ step, caption }) });
    if (!mounted) return setRefusedFor(result);
    player.current = mounted;
    setAt({ step: mounted.step, caption: captionAt(result, mounted.step) });
    setPlaying(mounted.playing === true);
    // The player starts, stops at a phase's end and stops off screen by itself, saying nothing: its state is read
    // a few times a second so Play/Pause says what the figure is doing.
    const watch = result.timeline?.loop ? setInterval(() => setPlaying(mounted.playing === true), 250) : undefined;
    return () => {
      clearInterval(watch);
      mounted.destroy();
      player.current = null;
    };
  }, [result]);
  if (result && !result.ok) return <FigureFailed reason={result.errors[0]} />;
  if (result && refusedFor === result) return <FigureFailed />;
  const turns = result?.ok === true && result.view !== undefined;
  const showReplay = steps > 0 && !reduced && !loop;
  const showPlay = loop !== undefined && !reduced;
  // After a control, the player says whether it plays on (Next and Back play one phase and stop).
  const control = (act: (p: Player) => void) => {
    const p = player.current;
    if (!p) return;
    act(p);
    setPlaying(p.playing === true);
  };
  return (
    <figure ref={frame} className="figure-block">
      <div ref={host} className={pictureClass(result !== null, turns)} />
      {(steps > 0 || onExpand) && (
        <div className="sketch-controls">
          {steps > 0 && (
            <button type="button" onClick={() => control((p) => p.back())} disabled={at.step <= (loop ? 1 : 0)}>
              Back
            </button>
          )}
          {steps > 0 && <span className="muted">{stepLabel(at.step, steps)}</span>}
          {steps > 0 && (
            <button type="button" onClick={() => control((p) => p.next())} disabled={at.step >= steps}>
              Next
            </button>
          )}
          {showPlay && (
            <button type="button" aria-pressed={playing} onClick={() => control((p) => (playing ? p.pause?.() : p.play?.()))}>
              {playing ? "Pause" : "Play"}
            </button>
          )}
          {showReplay && (
            <button type="button" onClick={() => player.current?.replay()}>
              Replay
            </button>
          )}
          {onExpand && (
            <button type="button" className="sketch-expand" aria-haspopup="dialog" onClick={(e) => onExpand(e.currentTarget, expandName(block, result))}>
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

/**
 * The name of a figure's expanded view: what the engine called the drawing, or, before it is drawn, the spec's title
 * as the engine's reader reads it; "A figure" without one.
 */
export function expandName(block: string, result: RenderResult | null): string {
  if (result?.ok) return figureName(result.svg);
  const read = normalise(block.trim());
  const title = read.ok && typeof read.spec.title === "string" ? read.spec.title.trim() : "";
  return title || "A figure";
}

/** The widest a figure is drawn in the dialog: the window, less the dialog's margins and padding. */
function dialogRoom(): number {
  return typeof window === "undefined" ? WIDEST : Math.min(1600, window.innerWidth - 96);
}

/**
 * A figure large, in the same dialog as a sketch's Expand (SK8): drawn again to the window's width, still playing,
 * with its steps and Replay. Named by the figure's title, as the caller knows it (nothing is drawn to find it). Esc
 * and a click on the backdrop close it; focus goes back to what opened it.
 */
export function FigureDialog({ block, name, opener, onClose }: { block: string; name: string; opener: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  const events = useMemo(() => sketchDialogEvents(() => closing.current()), []);
  const titleId = useId();
  useEffect(() => {
    if (!ref.current) return;
    return showModalFrom(ref.current, opener);
  }, []);
  return (
    <dialog ref={ref} className="sketch-dialog figure-dialog" aria-labelledby={titleId} {...events}>
      <div className="sketch-dialog-body">
        <div className="head-row">
          <h2 id={titleId}>{name}</h2>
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
