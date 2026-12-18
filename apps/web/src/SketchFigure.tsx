import { hasDrawing, mount, plan, read, still, type Mounted, type Scene } from "@openmente/sketch";
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";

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
  return <img className="drawing sketch" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}`} width={drawn.width} height={drawn.height} alt={drawn.alt} />;
}

/** A sketch block: drawn and set moving, or on the phone its still; a short note when nothing in it could be drawn. */
export function SketchBlock({ block }: { block: string }) {
  const given = useContext(GivenSketches);
  const scene = useMemo(() => read(block), [block]);
  if (!hasDrawing(scene)) return <p className="sketch-failed muted">{SKETCH_FAILED}</p>;
  const drawn = given?.get(block);
  if (drawn) return stillImage(drawn);
  if (given) return <StillSketch scene={scene} />;
  return <MovingSketch key={block} scene={scene} />;
}

/** A sketch as it ends, drawn here: on the phone, for one the computer didn't send drawn. */
function StillSketch({ scene }: { scene: Scene }) {
  const { svg, words } = useMemo(() => still(scene), [scene]);
  // The markup is built by the sketchbook from numbers and escaped labels only.
  return <div className="sketch-picture" role="img" aria-label={words} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** What a step says, with where it is among the steps. */
function stepLabel(step: number, steps: number): string {
  return `Step ${step + 1} of ${steps}`;
}

/**
 * A sketch drawn and set moving. Before it is mounted (and on a page drawn on the server) it is its still, as it ends.
 * Steps get Back and Next, and motion gets Replay; with reduced motion each step is shown as it ends, so there is no
 * Replay.
 */
function MovingSketch({ scene }: { scene: Scene }) {
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef<Mounted | null>(null);
  const [reduced] = useState(prefersReducedMotion);
  const [step, setStep] = useState(0);
  const plans = useMemo(() => plan(scene), [scene]);
  const first = useMemo(() => still(scene), [scene]);
  useLayoutEffect(() => {
    if (!host.current) return;
    const m = mount(host.current, scene, { reducedMotion: reduced, onStep: setStep });
    mounted.current = m;
    return () => {
      m.dispose();
      mounted.current = null;
    };
  }, [scene, reduced]);

  const steps = plans.length;
  const moves = plans.some((p) => p.tracks.length > 0);
  const caption = plans[step]?.caption ?? "";
  const showReplay = moves && !reduced;
  return (
    <figure className="sketch">
      {/* The markup is built by the sketchbook from numbers and escaped labels only. */}
      <div ref={host} className="sketch-picture" role="img" aria-label={first.words} dangerouslySetInnerHTML={{ __html: first.svg }} />
      {(steps > 1 || showReplay) && (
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
        </div>
      )}
      {caption && <figcaption aria-live="polite">{caption}</figcaption>}
    </figure>
  );
}
