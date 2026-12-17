import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

/**
 * A geometry figure to move (GM4): the figure the gateway drew, with a handle on each point given by its coordinates.
 * Dragging a handle (or moving it with the arrow keys) asks the gateway to draw the figure again with the point
 * there, the points built from it following. The gateway reads and draws the figure; the page only says where the
 * points are. Nothing is graded: it is for exploring.
 */

type Pt = [number, number];
/** The figure's frame in its own units: left, bottom, right, top. */
type Frame = [number, number, number, number];

export interface FigureDrawing {
  svg: string;
  width: number;
  height: number;
  alt: string;
}

/** What the gateway says can be moved: a point (x, y) of the figure is at (x0 + x·scale, y0 − y·scale) on the page. */
export interface Movable {
  frame: Frame;
  x0: number;
  y0: number;
  scale: number;
  step: number;
  points: { name: string; at: Pt; page: Pt }[];
}

/** The points moved, by name. */
export type Moves = Record<string, Pt>;

/** Coordinates the furthest a figure's point can be (the gateway's limit). */
const COORD_MAX = 1000;
/** How long the pointer rests before the figure is asked for again. */
const WAIT_MS = 40;

const show = (v: number) => String(Math.round(v * 10000) / 10000);

export const pointLabel = (name: string, at: Pt) => `Point ${name} at (${show(at[0])}, ${show(at[1])})`;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A place kept inside the figure's frame (and the gateway's limits). */
function inFrame(p: Pt, frame: Frame): Pt {
  const x = clamp(p[0], Math.max(frame[0], -COORD_MAX), Math.min(frame[2], COORD_MAX));
  const y = clamp(p[1], Math.max(frame[1], -COORD_MAX), Math.min(frame[3], COORD_MAX));
  return [x, y];
}

/** A place in the figure, on the grid of its step and inside its frame: where a dragged point goes. */
export function settle(p: Pt, step: number, frame: Frame): Pt {
  const snap = (v: number) => Math.round(Math.round(v / step) * step * 10000) / 10000;
  return inFrame([snap(p[0]), snap(p[1])], frame);
}

/** How many decimals a step has: 0.05 has 2. */
const decimalsOf = (step: number) => (String(step).split(".")[1] ?? "").length;

const ARROWS: Record<string, Pt> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

/**
 * Where an arrow key moves a point: one step its way from where it is, rounded only to the step's decimals (a point
 * written off the grid moves a step, not onto the grid). Null for any other key.
 */
export function nudged(at: Pt, key: string, step: number, frame: Frame): Pt | null {
  const d = ARROWS[key];
  if (!d) return null;
  const unit = 10 ** decimalsOf(step);
  const round = (v: number) => Math.round(v * unit) / unit;
  return inFrame([round(at[0] + d[0] * step), round(at[1] + d[1] * step)], frame);
}

/** Where a pointer is in the figure, from where it is on the picture as shown (which may be scaled down). */
export function figureAt(client: Pt, box: { left: number; top: number; width: number; height: number }, drawn: FigureDrawing, movable: Movable): Pt {
  const page: Pt = [((client[0] - box.left) / box.width) * drawn.width, ((client[1] - box.top) / box.height) * drawn.height];
  return [(page[0] - movable.x0) / movable.scale, (movable.y0 - page[1]) / movable.scale];
}

/** The figure asked for again, with its points moved and in the frame it was first drawn in. */
export async function askFigure(block: string, moves: Moves, frame: Frame): Promise<{ drawing: FigureDrawing | null }> {
  const points = Object.entries(moves)
    .map(([name, p]) => `${name}:${show(p[0])},${show(p[1])}`)
    .join(";");
  const query = `block=${encodeURIComponent(block)}&points=${encodeURIComponent(points)}&frame=${encodeURIComponent(frame.join(","))}`;
  const r = await fetch(`/api/drawings/geometry?${query}`);
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as { drawing: FigureDrawing | null };
}

/**
 * Asks for the figure as the learner moves it, without a storm of requests: it waits for the pointer to rest a
 * moment, keeps one request at a time, and while one is out, only the latest moves wait to be sent next. So the
 * figures come back in order, the last one for the last moves. `drawn` is told of each figure drawn and the moves it
 * was drawn for; `failed`, when the last moves can't be drawn (the gateway has nothing to draw, or didn't answer).
 * `stop` drops whatever is waiting or out.
 */
export function figureMover(
  ask: (moves: Moves) => Promise<{ drawing: FigureDrawing | null }>,
  drawn: (d: FigureDrawing, moves: Moves) => void,
  failed: () => void,
  wait = WAIT_MS,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: Moves | null = null;
  let busy = false;
  // Bumped by `stop`: an answer to a request sent before it is not shown.
  let round = 0;
  const sendWaiting = () => {
    if (busy || !waiting) return;
    const moves = waiting;
    const sentIn = round;
    waiting = null;
    busy = true;
    const answered = (drawing: FigureDrawing | null) => {
      if (sentIn !== round) return;
      if (drawing) drawn(drawing, moves);
      // (With newer moves waiting, they decide where the points end up.)
      else if (!waiting) failed();
    };
    ask(moves)
      .then((r) => answered(r.drawing))
      .catch(() => answered(null))
      .finally(() => {
        busy = false;
        sendWaiting();
      });
  };
  return {
    move(moves: Moves) {
      waiting = moves;
      clearTimeout(timer);
      timer = setTimeout(sendWaiting, wait);
    },
    stop() {
      round++;
      waiting = null;
      clearTimeout(timer);
    },
  };
}

/** Whether a figure drawn for these moves has a point somewhere else than written. */
function movedFromWritten(moves: Moves, movable: Movable): boolean {
  return movable.points.some((p) => {
    const at = moves[p.name];
    return at !== undefined && (at[0] !== p.at[0] || at[1] !== p.at[1]);
  });
}

/**
 * The figure with its handles at `moves` (where the learner has put the points), and, once the figure drawn has
 * moved (`drawnMoves`), a line saying so with Reset. `cantDraw`: the last place couldn't be drawn.
 */
export function FigureView({ drawn, movable, moves, drawnMoves, cantDraw, onPlace, onReset, onPointer }: {
  drawn: FigureDrawing;
  movable: Movable;
  moves: Moves;
  drawnMoves: Moves;
  cantDraw: boolean;
  onPlace: (name: string, at: Pt) => void;
  onReset: () => void;
  onPointer?: (name: string, e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const moved = movedFromWritten(drawnMoves, movable);
  const onKey = (name: string, at: Pt) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = nudged(at, e.key, movable.step, movable.frame);
    if (!next) return;
    e.preventDefault();
    onPlace(name, next);
  };
  return (
    <figure className="moving-figure">
      <div className="moving-figure-picture" style={{ maxWidth: drawn.width }}>
        <img className="drawing geometry" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}`} width={drawn.width} height={drawn.height} alt={drawn.alt} />
        {movable.points.map((p) => {
          const at = moves[p.name] ?? p.at;
          const page: Pt = [movable.x0 + at[0] * movable.scale, movable.y0 - at[1] * movable.scale];
          return (
            <button
              key={p.name}
              type="button"
              className="figure-handle"
              aria-label={pointLabel(p.name, at)}
              title={`Drag ${p.name}, or use the arrow keys`}
              style={{ left: `${(page[0] / drawn.width) * 100}%`, top: `${(page[1] / drawn.height) * 100}%` }}
              onKeyDown={onKey(p.name, at)}
              onPointerDown={(e) => onPointer?.(p.name, e)}
              onPointerMove={(e) => onPointer?.(p.name, e)}
              onPointerUp={(e) => onPointer?.(p.name, e)}
              onPointerCancel={(e) => onPointer?.(p.name, e)}
            />
          );
        })}
      </div>
      {cantDraw && <p className="hint figure-cant" role="status">Can't draw it there.</p>}
      {moved && (
        <figcaption className="hint figure-moved">
          Moved: lengths and angles shown are measured. <button type="button" className="link" onClick={onReset}>Reset</button>
        </figcaption>
      )}
    </figure>
  );
}

/** A figure the learner can move: the drawing first given, and its points as they are moved. */
export function MovingFigure({ block, drawn: first, movable }: { block: string; drawn: FigureDrawing; movable: Movable }) {
  const [drawn, setDrawn] = useState(first);
  // Where the learner has put the points, and the moves the figure shown was drawn for.
  const [moves, setMoves] = useState<Moves>({});
  const [drawnMoves, setDrawnMoves] = useState<Moves>({});
  const [cantDraw, setCantDraw] = useState(false);
  const latest = useRef<Moves>({});
  const lastDrawn = useRef<Moves>({});
  const dragging = useRef<string | null>(null);
  const mover = useMemo(() => {
    const onDrawn = (d: FigureDrawing, m: Moves) => {
      lastDrawn.current = m;
      setDrawn(d);
      setDrawnMoves(m);
      setCantDraw(false);
    };
    // The handles go back to where the figure shown has them.
    const onFailed = () => {
      latest.current = lastDrawn.current;
      setMoves(lastDrawn.current);
      setCantDraw(true);
    };
    return figureMover((m) => askFigure(block, m, movable.frame), onDrawn, onFailed);
  }, [block, movable.frame]);
  useEffect(() => () => mover.stop(), [mover]);

  const place = (name: string, at: Pt) => {
    const was = latest.current[name] ?? movable.points.find((p) => p.name === name)?.at;
    if (was && was[0] === at[0] && was[1] === at[1]) return;
    const next = { ...latest.current, [name]: at };
    latest.current = next;
    setMoves(next);
    mover.move(next);
  };
  const reset = () => {
    mover.stop();
    latest.current = {};
    lastDrawn.current = {};
    setMoves({});
    setDrawnMoves({});
    setCantDraw(false);
    setDrawn(first);
  };
  const onPointer = (name: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.type === "pointerdown") {
      dragging.current = name;
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (e.type !== "pointermove") {
      dragging.current = null;
      return;
    }
    // The handle's parent is the picture, as shown.
    const box = e.currentTarget.parentElement?.getBoundingClientRect();
    if (dragging.current !== name || !box) return;
    place(name, settle(figureAt([e.clientX, e.clientY], box, drawn, movable), movable.step, movable.frame));
  };
  return <FigureView drawn={drawn} movable={movable} moves={moves} drawnMoves={drawnMoves} cantDraw={cantDraw} onPlace={place} onReset={reset} onPointer={onPointer} />;
}
