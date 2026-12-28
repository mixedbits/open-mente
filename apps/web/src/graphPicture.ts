/** A picture saved from a graph goes into the system Downloads folder as openmente-….png. */
export function graphFileName(title?: string | null): string {
  const slug = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug ? `openmente-graph-${slug}` : "openmente-graph";
}

/** Mode bar config for a graph: camera PNG into Downloads, zoom/pan, and standard plot tools. */
export function graphModebarConfig(title?: string | null, { scrollZoom = false }: { scrollZoom?: boolean } = {}): Record<string, unknown> {
  return {
    displayModeBar: true,
    displaylogo: false,
    showSendToCloud: false,
    responsive: true,
    scrollZoom,
    toImageButtonOptions: { format: "png", filename: graphFileName(title), width: 1200, height: 800 },
    modeBarButtonsToRemove: ["sendChartToCloud", "lasso2d", "select2d"],
  };
}
