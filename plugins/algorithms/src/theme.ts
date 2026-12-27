/** The app's own colors, light and dark, so that a run looks like the lesson it stands in. */
const LIGHT = {
  surface: "#ffffff", stage: "#faf7f2", text: "#1f1a12", muted: "#6d6558", line: "#e6dfd3", edge: "#b9ae9e", tile: "#ffffff", bar: "#d6cdbf",
  accent: "#9a5200", onAccent: "#1f1a12", lit: "#fdebc8", litEdge: "#c26a00", litBar: "#f5a524", done: "#e3f3e9", doneEdge: "#1f8a4c", doneBar: "#7cc79b",
  word: "#8f3a9e", name: "#1f5fae", string: "#1a713e", number: "#9a5200", bad: "#c2382f", badSoft: "#fbe7e5",
};
const DARK: typeof LIGHT = {
  surface: "#1b1814", stage: "#24201a", text: "#f1ece4", muted: "#a39b8e", line: "#3d362d", edge: "#6b6153", tile: "#2e2922", bar: "#564d41",
  accent: "#fbbf4a", onAccent: "#1f1a12", lit: "#4a3510", litEdge: "#fbbf4a", litBar: "#f5a524", done: "#173a26", doneEdge: "#4cc27f", doneBar: "#2f8a57",
  word: "#d9a0e6", name: "#8ab8f2", string: "#7fcf9d", number: "#f2b26a", bad: "#ff7a70", badSoft: "#331a18",
};
/** Lines of a chart, in their order: told apart also by who sees few colors, on either `stage`. */
export const lineColors = (dark: boolean) => (dark ? ["#338ced", "#e76624", "#00a888", "#9887ef"] : ["#257de0", "#dc5a12", "#009673", "#6a4ce2"]);
export type Colors = typeof LIGHT;
export const colors = (dark: boolean): Colors => (dark ? DARK : LIGHT);
