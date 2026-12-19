/**
 * The closed lists a spec chooses its looks from: what a part is made of, how it is shaded, what texture lies on
 * it, and the colours a flow arrow may take. A spec names one of these; it never carries a colour of its own, so
 * every figure shares one palette in light and in dark.
 */

/** A colour as hue (degrees), saturation and lightness (percent). */
export type Hsl = readonly [number, number, number];

export const SHADE_NAMES = ["round", "soft", "flat", "sphere", "glow"] as const;
export type ShadeName = (typeof SHADE_NAMES)[number];

export const TEXTURE_NAMES = ["none", "strata", "stipple", "ripples", "cells", "hatch", "speckle", "bubbles"] as const;
export type TextureName = (typeof TEXTURE_NAMES)[number];

export type Material = {
  colour: Hsl;
  shade: ShadeName;
  texture: TextureName;
  /** Less than 1 for things seen through: glass, vapour, a membrane. */
  alpha: number;
};

function material(colour: Hsl, shade: ShadeName, texture: TextureName = "none", alpha: number = 1): Material {
  return { colour, shade, texture, alpha };
}

/** What a part can be made of. Natural stuff first, then plain colours for anything else. */
export const MATERIALS = {
  rock: material([28, 24, 60], "soft", "strata"),
  bedrock: material([218, 10, 56], "soft", "speckle"),
  soil: material([27, 44, 42], "soft", "stipple"),
  humus: material([24, 38, 27], "soft", "stipple"),
  sand: material([42, 62, 74], "soft", "stipple"),
  clay: material([16, 50, 58], "soft", "speckle"),
  magma: material([20, 94, 55], "glow", "bubbles"),
  lava: material([8, 88, 52], "glow"),
  fire: material([40, 96, 58], "glow"),
  water: material([204, 70, 62], "soft", "ripples"),
  ice: material([196, 60, 88], "round"),
  air: material([205, 72, 88], "soft"),
  cloud: material([212, 24, 95], "round"),
  ash: material([30, 7, 60], "round"),
  metal: material([215, 14, 68], "round"),
  steel: material([215, 16, 50], "round"),
  glass: material([195, 45, 86], "round", "none", 0.6),
  wood: material([28, 46, 46], "soft", "strata"),
  leaf: material([108, 46, 48], "round"),
  stem: material([84, 46, 56], "round"),
  tissue: material([10, 62, 80], "round"),
  muscle: material([2, 58, 58], "round"),
  bone: material([42, 38, 88], "round"),
  fat: material([47, 78, 76], "round"),
  membrane: material([34, 72, 72], "round"),
  fluid: material([78, 52, 86], "soft", "stipple"),
  vapour: material([205, 30, 94], "round", "none", 0.75),
  red: material([356, 70, 54], "round"),
  orange: material([26, 86, 58], "round"),
  yellow: material([46, 88, 62], "round"),
  green: material([128, 46, 46], "round"),
  lime: material([86, 54, 62], "round"),
  teal: material([180, 48, 46], "round"),
  blue: material([218, 62, 56], "round"),
  sky: material([200, 68, 72], "round"),
  purple: material([268, 42, 60], "round"),
  pink: material([338, 62, 74], "round"),
  brown: material([24, 40, 42], "round"),
  grey: material([215, 8, 62], "round"),
  white: material([210, 20, 97], "round"),
  dark: material([215, 14, 26], "round"),
} as const satisfies Record<string, Material>;

export type MaterialName = keyof typeof MATERIALS;
export const MATERIAL_NAMES = Object.keys(MATERIALS) as MaterialName[];

export const FLOW_COLOURS = {
  red: [356, 72, 50],
  blue: [218, 68, 52],
  orange: [24, 90, 52],
  yellow: [44, 92, 50],
  green: [140, 52, 38],
  teal: [184, 62, 36],
  purple: [272, 48, 54],
  grey: [215, 10, 46],
  dark: [215, 16, 24],
  white: [210, 20, 97],
} as const satisfies Record<string, Hsl>;

export type FlowColourName = keyof typeof FLOW_COLOURS;
export const FLOW_COLOUR_NAMES = Object.keys(FLOW_COLOURS) as FlowColourName[];

export type ThemeName = "light" | "dark";

export type Theme = {
  name: ThemeName;
  surface: string;
  text: string;
  muted: string;
  leader: string;
  rule: string;
};

export const THEMES: Record<ThemeName, Theme> = {
  light: { name: "light", surface: "#ffffff", text: "#262b33", muted: "#5d6673", leader: "#4b5360", rule: "#e3e6ea" },
  dark: { name: "dark", surface: "#15181d", text: "#e8ebf0", muted: "#a2abb8", leader: "#c5ccd6", rule: "#2b3038" },
};

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function channelToHex(channel: number): string {
  return Math.round(clamp(channel, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");
}

export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = clamp(saturation, 0, 100) / 100;
  const l = clamp(lightness, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const sector = (((hue % 360) + 360) % 360) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const floor = l - chroma / 2;
  let rgb: [number, number, number];
  if (sector < 1) rgb = [chroma, second, 0];
  else if (sector < 2) rgb = [second, chroma, 0];
  else if (sector < 3) rgb = [0, chroma, second];
  else if (sector < 4) rgb = [0, second, chroma];
  else if (sector < 5) rgb = [second, 0, chroma];
  else rgb = [chroma, 0, second];
  return `#${channelToHex(rgb[0] + floor)}${channelToHex(rgb[1] + floor)}${channelToHex(rgb[2] + floor)}`;
}

/**
 * The same colour as it sits on the dark surface: pale fills come down so a large area doesn't glare, deep ones
 * come up a little so they stay apart from the background, and everything loses a touch of saturation.
 */
function forTheme(colour: Hsl, theme: ThemeName): Hsl {
  if (theme === "light") return colour;
  const [hue, saturation, lightness] = colour;
  return [hue, saturation * 0.82, 16 + lightness * 0.5];
}

/** The tones one material is drawn in: all the same hue, so a shadow or an outline never reads as grey or black. */
export type Tones = {
  base: string;
  light: string;
  lighter: string;
  shade: string;
  deep: string;
  outline: string;
  hot: string;
};

export function tonesOf(colour: Hsl, theme: ThemeName): Tones {
  const [hue, saturation, lightness] = forTheme(colour, theme);
  const towardWhite = (amount: number): number => lightness + (100 - lightness) * amount;
  // A shadow on a coloured thing is a deeper, slightly richer and cooler version of it, not the colour plus black.
  const outlineLightness = theme === "light" ? lightness * 0.46 : lightness * 0.42;
  return {
    base: hslToHex(hue, saturation, lightness),
    light: hslToHex(hue, saturation * 0.95, towardWhite(0.3)),
    lighter: hslToHex(hue, saturation * 0.9, towardWhite(0.62)),
    shade: hslToHex(hue - 4, Math.min(100, saturation + 6), lightness * 0.84),
    deep: hslToHex(hue - 8, Math.min(100, saturation + 10), lightness * 0.66),
    outline: hslToHex(hue - 6, Math.min(100, saturation + 12), outlineLightness),
    hot: hslToHex(hue + 26, 100, Math.min(92, towardWhite(0.55))),
  };
}

export function materialTones(name: MaterialName, theme: ThemeName): Tones {
  return tonesOf(MATERIALS[name].colour, theme);
}

export function flowTones(name: FlowColourName, theme: ThemeName): Tones {
  const colour = FLOW_COLOURS[name];
  if (theme === "light") return tonesOf(colour, "light");
  // An arrow has to stand out on the dark surface, so it is lifted rather than dimmed.
  return tonesOf([colour[0], colour[1] * 0.9, Math.min(92, colour[2] + 14)], "light");
}
