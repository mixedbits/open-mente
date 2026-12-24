# The engine

[Arasan](https://github.com/jdart1/arasan-chess) by Jon Dart, under the MIT licence in `LICENSE`. Built from our fork,
`mixedbits/arasan-chess`, at commit `55370d2e` (27.0 and later work), with `no-tablebases.patch`: it lets the engine be built
without endgame tablebases, which it isn't given here.

| File | |
| --- | --- |
| `arasan.nnue` | Its network, `network/arasanv11-20261205.nnue` in the fork. The same for every platform |
| `book.bin` | Its opening book, `book/book.bin` in the fork, as its author made it. The same for every platform |
| `darwin-arm64/arasan` | The program for a Mac with Apple silicon, macOS 11 or later |

Other platforms have no engine yet: there the plugin works by the rules alone. To build it, in the fork's `src`:

```sh
git apply /path/to/no-tablebases.patch
MACOSX_DEPLOYMENT_TARGET=11.0 make CC=clang++ BUILD_TYPE=neon EXE=arasan SYZYGY_TBS= ARASAN_VERSION=27.0
strip ../bin/arasan && codesign -s - -f ../bin/arasan   # enough to run it on the same computer
```

The one here is signed by MixedBits, LLC and accepted by Apple (notarized), so it runs on other people's Macs. macOS asks Apple
about it the first time, for which the Mac has to be online. A new build has to be signed and sent again. Each build stays in the repository's history for good (the network alone is 35 MB), so replace one only for a reason.
