/**
 * What an equation or expression of one to three variables is, as a graph (GR1, D86). Worked out on
 * this computer from what was typed: nothing is sent anywhere and no model is called.
 *
 * - y = f(x), x = f(y), or an expression in one variable: a curve.
 * - r = f(θ): a polar curve.
 * - An equation in two variables (x² + y² = 1): the curve where it holds.
 * - z = f(x, y), or an expression in two variables: a surface.
 * - An equation in three variables (x² + y² + z² = 4): the surface where it holds.
 * - A limit (lim x→2 of an expression in x): the curve near the point approached, with what its
 *   values approach from each side, worked out from values close to it (`Limit`).
 *
 * Other letters are values to give first, one per line ("a = 2"), so a family of curves can be tried.
 */

export type { Approach, Graph, Limit, Parsed } from "./graphTypes.ts";
export { approaches, approachesExactly, limitOf, settles } from "./graphLimit.ts";
export { fromTex } from "./graphTex.ts";
export { GRAPHS_MAX, readGraph, readGraphs, withEquation } from "./graphRead.ts";
export { range3, sampleCurve, sampleGrid, sampleVolume, type Range } from "./graphSample.ts";
