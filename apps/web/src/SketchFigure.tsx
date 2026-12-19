import { hasDrawing, INK_AT_MOST, inkFor, leastScale, mount, plan, read, sizeOfStill, still, type Mounted, type PictureSize, type Scene } from "@openmente/sketch";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from "react";
import { LuMaximize2 } from "react-icons/lu";

/**
 * A sketch the tutor drew (SK2, D139): the lines of a `sketch` block, read by the sketchbook's grammar and drawn by its
 * code as SVG, then set moving. Nothing written in the block becomes markup: the SVG is built from numbers and escaped
 * labels only (`packages/sketch/src/render.ts`), and is the only thing put into the page as markup.
 */

/** A sketch's still as the computer drew it (SK2), for the phone. */
export interface SketchDrawn {
  svg: string;
  width: number;
  height: number;
  alt: string;
}

/**
 * Sketches drawn ahead as stills, by their blocks' lines (SK2): the phone is sent a question's sketches drawn, and
 * nothing moves there. Null (the app): each sketch is drawn and set moving here.
 */
export const GivenSketches = createContext<ReadonlyMap<string, SketchDrawn> | null>(null);

/** Shown in place of a sketch with nothing in it that could be drawn. */
export const SKETCH_FAILED = "This picture couldn't be drawn.";

function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function stillImage(drawn: SketchDrawn) {
  return (
    <div className="sketch-scroll" style={sizedAt(drawn.svg)}>
      <img className="drawing sketch" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}`} width={drawn.width} height={drawn.height} alt={drawn.alt} />
    </div>
  );
}

/**
 * What the page's styles fit a sketch to its card with (DW2, D160), from its still: its own width and height, and the
 * least it is scaled (its smallest text is then 11 px; past that it scrolls across).
 */
export function sizedAt(svg: string): CSSProperties {
  const size = sizeOfStill(svg);
  return { "--sketch-w": size.width, "--sketch-h": size.height, "--sketch-least": Math.round(leastScale(size) * 1000) / 1000 } as CSSProperties;
}

/** How much larger than its own size a picture is shown in a box: it is fitted inside, so the lesser of across and down. */
export function shownScale(box: { width: number; height: number }, size: PictureSize): number {
  return Math.min(box.width / size.width, box.height / size.height);
}

/**
 * What a sketch is drawn with where it is shown (the sketchbook's `ink`): its text and strokes at most `most` times
 * their written size, however large its shapes are shown. Null until its card has been measured; measured again when
 * the card's size changes. Reading the size here and drawing in a later effect keeps a page of sketches to one layout.
 */
function useInk(host: RefObject<HTMLElement | null>, size: PictureSize, most: number): number | null {
  const [ink, setInk] = useState<number | null>(null);
  useLayoutEffect(() => {
    const card = host.current;
    if (!card) return;
    const measure = () => {
      const svg = card.querySelector("svg");
      if (svg) setInk(inkFor(shownScale(svg.getBoundingClientRect(), size), most));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, [host, size, most]);
  return ink;
}

/** A sketch block: drawn and set moving, or on the phone its still; a short note when nothing in it could be drawn. */
export function SketchBlock({ block }: { block: string }) {
  const given = useContext(GivenSketches);
  const scene = useMemo(() => read(block), [block]);
  if (!hasDrawing(scene)) return <p className="sketch-failed muted">{SKETCH_FAILED}</p>;
  const drawn = given?.get(block);
  if (drawn) return stillImage(drawn);
  if (given) return <StillSketch scene={scene} />;
  return <ExpandableSketch key={block} block={block} scene={scene} />;
}

/** The sketch under a research tutor's reply (SK2): drawn, or the note that it couldn't be when the reply's sketch was lost (SK9). */
export function ReplySketch({ sketch, lost }: { sketch: string | null; lost: boolean }) {
  if (sketch) return <SketchBlock block={sketch} />;
  if (lost) return <p className="sketch-failed muted">{SKETCH_FAILED}</p>;
  return null;
}

/** A sketch set moving, with Expand: the same sketch, large, in a dialog (SK8). Focus goes back to Expand when it closes. */
function ExpandableSketch({ block, scene }: { block: string; scene: Scene }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <MovingSketch scene={scene} onExpand={setOpener} />
      {opener && <SketchDialog block={block} opener={opener} onClose={() => setOpener(null)} />}
    </>
  );
}

/** What a modal dialog needs of the page's <dialog>. */
type DialogElement = Pick<HTMLDialogElement, "open" | "showModal" | "close">;

/**
 * Opens a dialog as a modal (the page behind it is inert, Esc closes it) and gives back how to close it: focus goes
 * back to what opened it, the Expand button or the Sketchbook's entry. The opener is the button clicked, not the
 * page's focus: a click doesn't focus a button in every browser (Safari, the desktop app's window on a Mac).
 */
export function showModalFrom(dialog: DialogElement, opener: HTMLElement | null): () => void {
  if (!dialog.open) dialog.showModal();
  return () => {
    if (dialog.open) dialog.close();
    opener?.focus();
  };
}

type DialogPointer = Pick<MouseEvent, "target" | "currentTarget">;

/**
 * How the sketch's dialog closes besides its Close button: Esc (the browser closes the dialog itself, and says so with
 * its `close` event) and a click on the backdrop: pressed and let go there. The dialog's content fills it, so only the
 * backdrop is the dialog element itself; a turn of a 3D sketch let go outside it isn't a click on the backdrop.
 */
export function sketchDialogEvents(onClose: () => void) {
  let downOnBackdrop = false;
  return {
    onClose: () => onClose(),
    onPointerDown: (e: DialogPointer) => {
      downOnBackdrop = e.target === e.currentTarget;
    },
    onClick: (e: DialogPointer) => {
      const onBackdrop = downOnBackdrop && e.target === e.currentTarget;
      downOnBackdrop = false;
      if (onBackdrop) onClose();
    },
  };
}

/** What a sketch's dialog is called: its title, or "A sketch". */
export function sketchName(scene: Scene): string {
  return scene.title?.trim() || "A sketch";
}

/** How much larger than its own size a sketch is drawn at most in the dialog: a lone dot doesn't fill the window. */
export const EXPAND_AT_MOST = 6;
/** How much larger than written a sketch's text and strokes are drawn at most in the dialog. */
export const EXPANDED_INK_AT_MOST = 2;

/** The largest a sketch is drawn in the dialog, from the size its still is drawn at (the package writes it). */
export function expandedLimit(svg: string): CSSProperties {
  const { width, height } = sizeOfStill(svg);
  return { "--sketch-max-w": `${width * EXPAND_AT_MOST}px`, "--sketch-max-h": `${height * EXPAND_AT_MOST}px` } as CSSProperties;
}

/**
 * A sketch large, in a dialog sized to the window (SK8): still moving, with its steps and Replay, at most four times
 * its own size and centred. Named by the sketch's title and described by its words. Drawn by the sketchbook from the
 * block, as in the text.
 */
export function SketchDialog({ block, opener, onClose }: { block: string; opener: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  const events = useMemo(() => sketchDialogEvents(() => closing.current()), []);
  const scene = useMemo(() => read(block), [block]);
  const drawn = useMemo(() => still(scene), [scene]);
  const titleId = useId();
  const wordsId = useId();
  useEffect(() => {
    if (!ref.current) return;
    return showModalFrom(ref.current, opener);
  }, []);
  return (
    <dialog ref={ref} className="sketch-dialog" aria-labelledby={titleId} aria-describedby={wordsId} {...events}>
      <div className="sketch-dialog-body" style={expandedLimit(drawn.svg)}>
        <div className="head-row">
          <h2 id={titleId}>{sketchName(scene)}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <p id={wordsId} className="visually-hidden">{drawn.words}</p>
        {hasDrawing(scene) ? <MovingSketch scene={scene} inkAtMost={EXPANDED_INK_AT_MOST} /> : <p className="sketch-failed muted">{SKETCH_FAILED}</p>}
      </div>
    </dialog>
  );
}

/** A sketch as it ends, drawn here: on the phone, for one the computer didn't send drawn. */
function StillSketch({ scene }: { scene: Scene }) {
  const host = useRef<HTMLDivElement>(null);
  const { svg, words } = useMemo(() => still(scene), [scene]);
  const size = useMemo(() => sizeOfStill(svg), [svg]);
  const ink = useInk(host, size, INK_AT_MOST);
  const fitted = useMemo(() => still(scene, { ink: ink ?? 1 }).svg, [scene, ink]);
  // The markup is built by the sketchbook from numbers and escaped labels only.
  return <div ref={host} className="sketch-picture" style={sizedAt(svg)} role="img" aria-label={words} dangerouslySetInnerHTML={{ __html: fitted }} />;
}

/** What a step says, with where it is among the steps. */
function stepLabel(step: number, steps: number): string {
  return `Step ${step + 1} of ${steps}`;
}

/**
 * A sketch drawn and set moving. Before it is mounted (and on a page drawn on the server) it is its still, as it ends.
 * Steps get Back and Next, and motion gets Replay; with reduced motion each step is shown as it ends, so there is no
 * Replay. `onExpand`: it has Expand, to see it large (SK8). `inkAtMost`: how much its text and strokes may grow.
 */
function MovingSketch({ scene, onExpand, inkAtMost = INK_AT_MOST }: { scene: Scene; onExpand?: (opener: HTMLElement) => void; inkAtMost?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  const [reduced] = useState(prefersReducedMotion);
  const [step, setStep] = useState(0);
  const plans = useMemo(() => plan(scene), [scene]);
  const first = useMemo(() => still(scene), [scene]);
  const size = useMemo(() => sizeOfStill(first.svg), [first]);
  const ink = useInk(host, size, inkAtMost);
  const playing = useRef<{ scene: Scene; step: number } | null>(null);
  useLayoutEffect(() => {
    if (!host.current || ink === null) return;
    const before = playing.current;
    const onStep = (at: number) => {
      playing.current = { scene, step: at };
      setStep(at);
    };
    const m = mount(host.current, scene, { reducedMotion: reduced, onStep, ink });
    // Drawn again because its card's size changed: it stays on the step it was on, as it ends, and doesn't play again.
    if (before?.scene === scene) m.show(before.step);
    mounted.current = m;
    return () => {
      m.dispose();
      mounted.current = null;
    };
  }, [scene, reduced, ink]);

  const steps = plans.length;
  const moves = plans.some((p) => p.tracks.length > 0);
  const caption = plans[step]?.caption ?? "";
  const showReplay = moves && !reduced;
  return (
    <figure className="sketch">
      {/* The markup is built by the sketchbook from numbers and escaped labels only. */}
      <div ref={host} className="sketch-picture" style={sizedAt(first.svg)} role="img" aria-label={first.words} dangerouslySetInnerHTML={{ __html: first.svg }} />
      {(steps > 1 || showReplay || onExpand) && (
        <div className="sketch-controls">
          {steps > 1 && (
            <button type="button" onClick={() => mounted.current?.show(step - 1)} disabled={step === 0}>
              Back
            </button>
          )}
          {steps > 1 && <span className="muted">{stepLabel(step, steps)}</span>}
          {steps > 1 && (
            <button type="button" onClick={() => mounted.current?.go(step + 1)} disabled={step === steps - 1}>
              Next
            </button>
          )}
          {showReplay && (
            <button type="button" onClick={() => mounted.current?.replay()}>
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
      {caption && <figcaption aria-live="polite">{caption}</figcaption>}
    </figure>
  );
}
