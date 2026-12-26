# Third-party notices

OpenMente includes the following software from other projects. Each is distributed under its own license.

The packages in the desktop app, and the libraries inside Bun and the math checker's Python, are listed with their license texts in [`licenses/THIRD_PARTY_LICENSES.txt`](licenses/THIRD_PARTY_LICENSES.txt), written by `pnpm licenses:generate` (run it when a dependency changes). The ones below need more said.

## FigureFactory

- Source: https://github.com/mixedbits/figure-factory (commit `cc62ada`, after `v0.3.0`)
- License: Apache License 2.0
- Used for: drawing the `figure` blocks the tutors write (FE4, D163)

```
FigureFactory
Copyright 2026 MixedBits, LLC

This product includes software developed by MixedBits, LLC.
```

## resvg-wasm (resvg)

- Source: https://github.com/yisibl/resvg-js (`@resvg/resvg-wasm` 2.6.2, unmodified), built from resvg, https://github.com/linebender/resvg
- License: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/). Its WebAssembly module statically links the Rust standard library (MIT or Apache 2.0) and Rust crates under the MIT, Apache 2.0, BSD 2-Clause, BSD 3-Clause, MPL-2.0, Unicode-3.0 and Zlib licenses: each crate, its license and the license texts are in [`licenses/resvg-wasm-2.6.2-crates.md`](licenses/resvg-wasm-2.6.2-crates.md) (generated with cargo-about; shipped in the desktop app's `licenses` folder)
- Used for: drawing a tutor's figure as a PNG on this computer, for the tutor's model to look at (D166). The library is used as published; its source is at the addresses above.

## Bun

- Source: https://github.com/oven-sh/bun, and its WebKit, https://github.com/oven-sh/webkit
- License: MIT. It statically links JavaScriptCore (LGPL 2) and TinyCC (LGPL 2.1), among others: its notices, which also say how to rebuild it with a changed JavaScriptCore, and the LGPL texts are in `THIRD_PARTY_LICENSES.txt`
- Used for: running the gateway, which is compiled with it into one program (`apps/desktop/scripts/build-sidecar.mjs`)
