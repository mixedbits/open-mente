/**
 * The design system: one object a figure is drawn from. Nothing else in the engine names a colour, a font or a size
 * of type, so a new look is a new theme and a spec can never choose any of them.
 */

import { type ColorName, COLORS } from "./format.ts";

export type HueName =
  | "blue"
  | "indigo"
  | "violet"
  | "pink"
  | "rose"
  | "orange"
  | "amber"
  | "green"
  | "teal"
  | "cyan"
  | "slate";

/** One colour role in four strengths: a wash to fill with, a line to border with, an ink to draw with, a solid mark. */
export interface Hue {
  tint: string;
  border: string;
  ink: string;
  solid: string;
}

export interface Theme {
  name: "light" | "dark";
  /**
   * For paper: nothing is drawn with a filter. Converters to PDF commonly drop filters, and a figure must read as
   * well without its soft shadows: every card has its border, and a solid's shadow is a flat tone.
   */
  print?: boolean;
  font: string;
  /** The page a figure sits on, and the dots of its grid. */
  canvas: string;
  dot: string;
  /** A card: its face (top to bottom), its plain border, the shadow under it. */
  cardTop: string;
  cardBottom: string;
  cardBorder: string;
  shadow: string;
  shadowNear: number;
  shadowFar: number;
  /** Text, strongest to faintest. */
  text: string;
  textMuted: string;
  textFaint: string;
  /** Edges of a diagram and their arrowheads. */
  edge: string;
  /** The thin line from a label to the thing it names, drawn across coloured artwork, so stronger than an edge. */
  leader: string;
  /** A group of nodes: its wash, border and caption. */
  groupFill: string;
  groupBorder: string;
  groupLabel: string;
  /** A chart's gridlines and axis line. */
  grid: string;
  axis: string;
  hues: Record<HueName, Hue>;
  /**
   * Colours of a chart's series, in the order they are given out: never cycled, so a chart shows at most this many.
   * Each list is checked against its own surface for lightness, chroma, and separation under colour-blindness.
   */
  series: readonly string[];
  /** The colour of what is folded into "Other". */
  seriesOther: string;
  /**
   * The colours a bold flow arrow of an illustration may be named: the same hues as a diagram's cards and a chart's
   * series, so an arrow called "blue" is the blue of everything else on the page.
   */
  flows: Record<FlowName, FlowColour>;
}

/** The colours a spec may name: one list, the format's, wherever a colour is named. */
export const FLOW_NAMES = COLORS;
export type FlowName = ColorName;

/** The hue of the theme each colour a spec may name is drawn in, on a node, a group or a series. */
export const HUE_OF: Readonly<Record<ColorName, HueName>> = {
  red: "rose",
  orange: "orange",
  yellow: "amber",
  green: "green",
  teal: "teal",
  cyan: "cyan",
  blue: "blue",
  indigo: "indigo",
  purple: "violet",
  pink: "pink",
  grey: "slate",
  // A card or a series is never black or white: on those the two neutral names are the grey.
  dark: "slate",
  white: "slate",
};

/** A flow arrow's colour, and the colour of the numbered badge that names the arrow in the labels. */
export interface FlowColour {
  fill: string;
  badge: string;
}

/** The flow colours of a theme from its hues: the solid mark for the arrow, the ink for its badge. */
function flowsOf(hues: Record<HueName, Hue>, dark: FlowColour, white: FlowColour): Record<FlowName, FlowColour> {
  const from = (hue: Hue): FlowColour => ({ fill: hue.solid, badge: hue.ink });
  return {
    red: from(hues.rose),
    orange: from(hues.orange),
    yellow: from(hues.amber),
    green: from(hues.green),
    teal: from(hues.teal),
    cyan: from(hues.cyan),
    blue: from(hues.blue),
    indigo: from(hues.indigo),
    purple: from(hues.violet),
    pink: from(hues.pink),
    grey: from(hues.slate),
    dark,
    white,
  };
}

/** Sizes of type and the spacing grid, the same in both themes. */
export const TYPE = {
  title: 16,
  subtitle: 12.5,
  node: 13,
  detail: 11.5,
  edge: 11,
  group: 10.5,
  axis: 11,
  legend: 11.5,
  caption: 10.5,
} as const;

/** A node's text shown smaller than this, once a figure is fitted to the width it is shown at, is too small to read. */
export const READABLE = 11;

/** Line heights for text set in lines of its own: a wrapped title, a caption under a figure, a label and its note. */
export const LEADING = {
  title: 22,
  subtitle: 17,
  node: 17,
  detail: 15,
} as const;

export const SPACE = {
  /** Room between the figure's edge and its content. */
  margin: 28,
  /** Corner radius of a card, a group and the figure itself. */
  radius: 11,
  groupRadius: 14,
  frameRadius: 16,
} as const;

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const LIGHT_HUES: Record<HueName, Hue> = {
  blue: { tint: "#E8F0FF", border: "#B4CAF9", ink: "#2A5CD6", solid: "#3D72EA" },
  indigo: { tint: "#ECEEFF", border: "#C2C7F9", ink: "#4650D6", solid: "#5E69EA" },
  violet: { tint: "#F1ECFF", border: "#CEC1FA", ink: "#6A44D4", solid: "#8061E8" },
  pink: { tint: "#FCE9F5", border: "#F2BADD", ink: "#B22E88", solid: "#D94FA8" },
  rose: { tint: "#FDEAEE", border: "#F5BCC7", ink: "#C0294D", solid: "#E24D71" },
  orange: { tint: "#FDEDE2", border: "#F5C5A2", ink: "#BC5211", solid: "#EC7A2E" },
  amber: { tint: "#FCF1D8", border: "#EFCD86", ink: "#9C5F06", solid: "#DE9A1F" },
  green: { tint: "#E4F6EC", border: "#A6DDBF", ink: "#127A54", solid: "#22A06B" },
  teal: { tint: "#DFF5F2", border: "#9DDAD2", ink: "#0E756D", solid: "#17A398" },
  cyan: { tint: "#DFF4FA", border: "#A1DAE9", ink: "#0A7893", solid: "#1AA3C4" },
  slate: { tint: "#EEF1F5", border: "#CCD2DB", ink: "#465166", solid: "#6B7689" },
};

const DARK_HUES: Record<HueName, Hue> = {
  blue: { tint: "#1A2A4D", border: "#2F4C8C", ink: "#8DB1FF", solid: "#5B8DF0" },
  indigo: { tint: "#20254F", border: "#3B4296", ink: "#A5ACFF", solid: "#7681F3" },
  violet: { tint: "#2A2351", border: "#4C3E93", ink: "#B9A6FF", solid: "#9078F1" },
  pink: { tint: "#3C1A33", border: "#76305F", ink: "#FF9CD9", solid: "#E667B7" },
  rose: { tint: "#3E1A25", border: "#7A2E44", ink: "#FF95AC", solid: "#ED6585" },
  orange: { tint: "#3C2414", border: "#774320", ink: "#FFA970", solid: "#F08A48" },
  amber: { tint: "#392C10", border: "#6E541B", ink: "#F3C366", solid: "#E3A83A" },
  green: { tint: "#12342A", border: "#205F4A", ink: "#62D7A9", solid: "#33BC8A" },
  teal: { tint: "#0F3431", border: "#1D5F59", ink: "#60D5C9", solid: "#2CB6A8" },
  cyan: { tint: "#0F3140", border: "#1C5B72", ink: "#69D3ED", solid: "#30B4D3" },
  slate: { tint: "#262B34", border: "#3E4553", ink: "#B5BECC", solid: "#8892A4" },
};

export const LIGHT: Theme = {
  name: "light",
  font: FONT,
  canvas: "#FCFCFD",
  dot: "#E3E5EA",
  cardTop: "#FFFFFF",
  cardBottom: "#FAFBFC",
  cardBorder: "#D9DDE4",
  shadow: "#1B2333",
  shadowNear: 0.07,
  shadowFar: 0.08,
  text: "#161A23",
  textMuted: "#5F6878",
  textFaint: "#8A93A3",
  edge: "#7A8496",
  leader: LIGHT_HUES.slate.ink,
  groupFill: "#F3F5F8",
  groupBorder: "#DDE1E8",
  groupLabel: "#667085",
  grid: "#E9EBF0",
  axis: "#AEB5C2",
  hues: LIGHT_HUES,
  series: ["#3D72EA", "#EC7A2E", "#17A398", "#8061E8", "#E24D71", "#DE9A1F"],
  seriesOther: "#B4BAC6",
  flows: flowsOf(LIGHT_HUES, { fill: "#161A23", badge: "#161A23" }, { fill: "#FFFFFF", badge: LIGHT_HUES.slate.ink }),
};

export const DARK: Theme = {
  name: "dark",
  font: FONT,
  canvas: "#0D0F14",
  dot: "#22262F",
  cardTop: "#1D2029",
  cardBottom: "#171A21",
  cardBorder: "#30353F",
  shadow: "#000000",
  shadowNear: 0.4,
  shadowFar: 0.45,
  text: "#ECEEF2",
  textMuted: "#9BA4B4",
  textFaint: "#6F7888",
  edge: "#788293",
  leader: DARK_HUES.slate.ink,
  groupFill: "#13161C",
  groupBorder: "#2A2F39",
  groupLabel: "#8E97A7",
  grid: "#20242C",
  axis: "#4A5160",
  hues: DARK_HUES,
  series: ["#4F86EC", "#E0763A", "#1FA598", "#8A72EE", "#E25C7E", "#C9922B"],
  seriesOther: "#566070",
  // On the dark surface a "dark" arrow would vanish, so it is the pale ink that lines are drawn in there.
  flows: flowsOf(DARK_HUES, { fill: DARK_HUES.slate.ink, badge: DARK_HUES.slate.ink }, { fill: "#FFFFFF", badge: "#ECEEF2" }),
};

export function themeOf(name: "light" | "dark"): Theme {
  if (name === "dark") return DARK;
  return LIGHT;
}
