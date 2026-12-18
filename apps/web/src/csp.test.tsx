import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import config from "../vite.config.ts";
import { APP_CSP } from "../../../packages/gateway/src/net/csp.ts";
import { ReaderFigure } from "./Reader.tsx";
import type { SnapshotBlock } from "./api.ts";

// The app contacts nobody but its gateway (D151).

describe("a copy's figure", () => {
  it("shows the picture saved with the copy, from the gateway, whatever the page's address for it was", () => {
    const block = { type: "figure", text: "A spectrum", image: 2, src: "https://attacker.example/pixel.png?k=1" } as SnapshotBlock;
    const html = renderToStaticMarkup(<ReaderFigure block={block} sourceId={7} version="2026-12-18T10:00:00Z" />);
    expect(html).toContain('src="/api/library/7/snapshot/image/2?v=2026-12-18T10%3A00%3A00Z"');
    expect(html).not.toContain("attacker");
    expect(html).not.toMatch(/src="https?:/);
  });
});

describe("the built pages", () => {
  it("carry the app's Content-Security-Policy as a meta tag, in the build only", () => {
    const plugin = (config as { plugins: Plugin[] }).plugins.flat().find((p) => p && (p as Plugin).name === "openmente-csp") as Plugin;
    expect(plugin.apply).toBe("build");
    const transform = plugin.transformIndexHtml as () => { tag: string; attrs: Record<string, string> }[];
    expect(transform()).toEqual([expect.objectContaining({ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: APP_CSP } })]);
    expect(APP_CSP).toContain("default-src 'self'");
    expect(APP_CSP).toContain("object-src 'none'");
  });
});
