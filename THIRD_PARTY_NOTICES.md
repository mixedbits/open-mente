# Third-party notices

OpenMente includes the following software from other projects. Each is distributed under its own licence.

## FigureFactory

- Source: https://github.com/mixedbits/figure-factory (tag `v0.2.0`)
- Licence: Apache License 2.0
- Used for: drawing the `figure` blocks the tutors write (FE4, D163)

```
FigureFactory
Copyright 2026 MixedBits, LLC

This product includes software developed by MixedBits, LLC.
```

## resvg-wasm (resvg)

- Source: https://github.com/yisibl/resvg-js (`@resvg/resvg-wasm` 2.6.2, unmodified), built from resvg, https://github.com/linebender/resvg
- Licence: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/). Its WebAssembly module statically links the Rust standard library (MIT or Apache 2.0) and Rust crates under the MIT, Apache 2.0, BSD 2-Clause, BSD 3-Clause, MPL-2.0, Unicode-3.0 and Zlib licences: each crate, its licence and the licence texts are in [`licenses/resvg-wasm-2.6.2-crates.md`](licenses/resvg-wasm-2.6.2-crates.md) (generated with cargo-about; shipped in the desktop app's `licenses` folder)
- Used for: drawing a tutor's figure as a PNG on this computer, for the tutor's model to look at (D166). The library is used as published; its source is at the addresses above.
