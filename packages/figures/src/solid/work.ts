import type { Scene3, Solid } from "./types.ts";

/**
 * How much work one render may spend on a 3D scene, and how finely the scene is drawn for it. A scene within the
 * limits can still ask for a great deal: forty turned profiles of thirty rings each, drawn four times for three
 * views and again for every panel. So the work is counted, in one place, for everything one call draws:
 *
 * - how finely curved surfaces are shaded goes down as what there is to draw goes up (`Detail`);
 * - a drawing made only to be measured, and a frame drawn while the figure is being dragged, are drawn coarsely;
 * - asking what hides what, which is what labels and leaders cost, stops when its budget is spent: from then on
 *   nothing is taken to be hidden, and the figure says so once.
 *
 * The counts are of things, not of time, so the same spec is drawn the same way on every machine.
 */

/** How finely a scene is drawn. */
export interface Detail {
  /** Stops of the gradient across a round side, and slices of a cone's side. */
  sideStops: number;
  fanSlices: number;
  /** Pixels between the places asked about when finding how much of a label's way to its solid is covered. */
  coverStep: number;
  /** Pieces of each quarter of a cut ball's round faces. */
  arcSteps: number;
  /** Whether solids throw shadows on the ground. */
  shadows: boolean;
}

const FINE: Detail = { sideStops: 13, fanSlices: 48, coverStep: 6, arcSteps: 18, shadows: true };
const MEDIUM: Detail = { sideStops: 7, fanSlices: 24, coverStep: 10, arcSteps: 14, shadows: true };
const COARSE: Detail = { sideStops: 5, fanSlices: 12, coverStep: 16, arcSteps: 10, shadows: true };
const COARSEST: Detail = { sideStops: 3, fanSlices: 8, coverStep: 24, arcSteps: 6, shadows: false };
/** Two tones to a round side and nothing else: what is left when even the coarsest drawing is too large. */
const PLAIN: Detail = { sideStops: 2, fanSlices: 4, coverStep: 48, arcSteps: 6, shadows: false };

/** What there is to draw, counted in surfaces, up to which each level of detail is used. */
const FINE_UP_TO = 260;
const MEDIUM_UP_TO = 900;
const COARSE_UP_TO = 3200;
const COARSEST_UP_TO = 4400;

/** What asking "is this point hidden" may cost in one render, counted in the surfaces looked at. */
const HIDING_BUDGET = 220_000;

/** How many surfaces a solid has to draw, and to look through when asked whether it hides a point. */
export function surfacesOf(solid: Solid): number {
  const body = solid.body;
  if (body.kind === "round") return Math.max(1, body.rings.length - 1);
  if (body.kind === "ball") return body.layers.length * 4;
  if (body.kind === "poly") return body.faces.length;
  return 1;
}

export function surfacesIn(scene: Scene3): number {
  let surfaces = 0;
  for (const solid of scene.solids) surfaces += surfacesOf(solid);
  return surfaces;
}

function detailFor(surfaces: number): Detail {
  if (surfaces <= FINE_UP_TO) return FINE;
  if (surfaces <= MEDIUM_UP_TO) return MEDIUM;
  if (surfaces <= COARSE_UP_TO) return COARSE;
  if (surfaces <= COARSEST_UP_TO) return COARSEST;
  return PLAIN;
}

export class Work {
  /** How many times over the scene is drawn for good in this render: its views, its panels. */
  private readonly panels: number;
  private drawings = 1;
  private surfaces = 0;
  private hiding = HIDING_BUDGET;
  /** How deep in drawings made only to be measured the engine is. */
  private measuring = 0;
  /** While a figure is dragged: every frame is drawn coarsely and nothing is asked about what hides what. */
  held = false;
  /** Whether the budget for what hides what ran out: the figure then says so, once. */
  spent = false;
  told = false;
  /** Set for a second go at a figure whose first drawing came out too large to hand over. */
  plain = false;

  constructor(panels: number = 1) {
    this.panels = Math.max(1, panels);
  }

  /** Says what is about to be drawn: a scene, and how many times its layout draws it (three views draw it four times). */
  scene(scene: Scene3, drawings: number): void {
    this.surfaces = surfacesIn(scene);
    this.drawings = Math.max(1, drawings);
  }

  get detail(): Detail {
    if (this.plain) return PLAIN;
    if (this.held) return COARSEST;
    const detail = detailFor(this.surfaces * this.drawings * this.panels);
    // A drawing that is only measured is painted as cheaply as can be, and is otherwise the drawing it measures:
    // its shadows and what its labels are found to be behind decide its size and its sides.
    if (this.measuring > 0) return { ...detail, sideStops: COARSEST.sideStops, fanSlices: COARSEST.fanSlices };
    return detail;
  }

  /** Runs `draw` as a drawing that is only measured: coarse, since only its size is used. */
  measure<T>(draw: () => T): T {
    this.measuring += 1;
    try {
      return draw();
    } finally {
      this.measuring -= 1;
    }
  }

  /**
   * Whether there is budget left to ask if `solid` hides a point, and takes what asking costs. With none left the
   * answer is taken to be "no": nothing more is found to be hidden.
   */
  mayAsk(solid: Solid): boolean {
    if (this.held) return false;
    if (this.hiding <= 0) {
      this.spent = true;
      return false;
    }
    this.hiding -= surfacesOf(solid);
    return true;
  }
}

let current = new Work();

/** Starts counting the work of one render; `endWork` gives back what was counted. */
export function beginWork(work: Work): void {
  current = work;
}

export function endWork(): Work {
  const done = current;
  current = new Work();
  return done;
}

/** The work of the render under way. */
export function work(): Work {
  return current;
}
