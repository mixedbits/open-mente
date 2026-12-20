// Only loaded under Bun: the compiled sidecar carries the renderer's WebAssembly inside it, and this is its path there.
// (Node can't read this kind of import; it finds the file in node_modules instead, in `figure-png.ts`.)
import wasm from "@resvg/resvg-wasm/index_bg.wasm" with { type: "file" };

export default wasm as unknown as string;
