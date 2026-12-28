import { describe, expect, it } from "vitest";
import { graphFileName, graphModebarConfig } from "./graphPicture.ts";

describe("saving a graph picture into Downloads", () => {
  it("gives files a recognizable name from the graph's title, or openmente-graph", () => {
    expect(graphFileName()).toBe("openmente-graph");
    expect(graphFileName("")).toBe("openmente-graph");
    expect(graphFileName("Area under sin(x) from 0 to π!")).toBe("openmente-graph-area-under-sin-x-from-0-to");
    expect(graphFileName("y = x^2")).toBe("openmente-graph-y-x-2");
    expect(graphFileName("<script>alert(1)</script>")).not.toMatch(/[<>\/]/);
  });
  it("turns on the corner tools and names the downloaded PNG", () => {
    const cfg = graphModebarConfig("Integral of x^2") as {
      displayModeBar: boolean;
      displaylogo: boolean;
      showSendToCloud: boolean;
      scrollZoom: boolean;
      toImageButtonOptions: { format: string; filename: string };
      modeBarButtonsToRemove: string[];
    };
    expect(cfg.displayModeBar).toBe(true);
    expect(cfg.displaylogo).toBe(false);
    expect(cfg.showSendToCloud).toBe(false);
    expect(cfg.scrollZoom).toBe(false);
    expect(cfg.toImageButtonOptions).toMatchObject({ format: "png", filename: "openmente-graph-integral-of-x-2" });
    expect(cfg.modeBarButtonsToRemove).not.toContain("toImage");
    expect(cfg.modeBarButtonsToRemove).toContain("sendChartToCloud");
  });
});
