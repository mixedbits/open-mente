# Third-party notices

OpenMente includes the following software from other projects. Each is distributed under its own licence.

## FigureFactory

- Source: https://github.com/mixedbits/figurefactory (tag `v0.1.1`)
- Licence: Apache License 2.0
- Used for: drawing the `figure` blocks the tutors write (FE4, D163)

```
FigureFactory
Copyright 2026 MixedBits, LLC

This product includes software developed by MixedBits, LLC.
```

## resvg-wasm (resvg)

- Source: https://github.com/yisibl/resvg-js (`@resvg/resvg-wasm` 2.6.2, unmodified), built from resvg, https://github.com/linebender/resvg
- Licence: Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/); the Rust libraries compiled into it with resvg (tiny-skia, usvg, fontdb, rustybuzz and others) are under the MIT, Apache 2.0 or BSD licences
- Used for: drawing a tutor's figure as a PNG on this computer, for the tutor's model to look at (D166). The library is used as published; its source is at the addresses above.
