/**
 * Every bound on what a spec may ask for, for every kind of figure. A whole list over its limit refuses the spec,
 * naming the limit; a single entry over its own limit is left out with a warning. Work is bounded by these alone.
 */
export const LIMITS = {
  /** Characters of JSON text read at all. */
  input: 200_000,

  title: 120,
  label: 80,
  note: 140,
  caption: 320,

  nodes: 60,
  edges: 120,
  groups: 16,
  groupDepth: 4,
  participants: 12,
  messages: 60,

  series: 6,
  points: 400,
  categories: 40,
  slices: 12,
  histogramValues: 5000,
  functions: 4,
  expression: 120,

  parts: 80,
  flows: 16,
  panels: 6,
  /** Points in one outline of an illustration's part. */
  outlinePoints: 64,
  pathChars: 1_500,
  pathSegments: 120,
  repeatCount: 60,
  repeatTotal: 300,
  treeDepth: 5,
  clipDepth: 4,
  coordMin: -50,
  coordMax: 150,

  /** Motion: steps of one figure, things one step may name under one verb, points of one move's path. */
  steps: 20,
  stepRefs: 40,
  movePoints: 8,
  /** A 3D scene: its solids, the shells of one ball, each kind of mark, the points of an outline or a profile. */
  solids: 40,
  shells: 8,
  marks: 24,
  profilePoints: 32,
  /** The largest size or coordinate of a solid, and the smallest size. */
  solidMax: 10_000,
  solidMin: 0.001,

  /** How many of each kind of message one figure can produce. */
  errors: 20,
  warnings: 40,
  notes: 30,
} as const;
