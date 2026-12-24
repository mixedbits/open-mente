# Local analysis

[KataGo](https://github.com/mixedbits/KataGo/tree/ffe7a0aa54e315a8809bf729b621a3e1b2699b83) at ffe7a0aa54e315a8809bf729b621a3e1b2699b83, using the CPU backend with Eigen 3.4.0.
The network is the unchanged `cpp/tests/models/g170-b6c96-s175395328-d26788732.bin.gz` from this revision.
See LICENSE for upstream notices. Eigen source is available from [the project](https://gitlab.com/libeigen/eigen/-/tree/3.4.0).

`human.bin` is KataGo's [Human SL network](https://github.com/lightvector/KataGo/releases/tag/v1.15.0), `b18c384nbt-humanv0`, which plays as people of a rank do. It is 94 MB, so it isn't kept here:
`scripts/fetch.ts` gets it for a build, checks it by its hash and unpacks it. `play.cfg` and `count.cfg` are how the opponent plays and how a game is counted.

Build from the fork root with CMake and Eigen available. Map the build paths out of the executable.

```sh
cmake -S cpp -B build -DCMAKE_BUILD_TYPE=Release -DUSE_BACKEND=EIGEN \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=11.0 -DCMAKE_CXX_FLAGS="-ffile-prefix-map=$PWD=."
cmake --build build -j4
strip build/katago
codesign --force --sign - build/katago   # enough to run it on the same computer
```

The one here is signed by MixedBits, LLC and accepted by Apple (notarized), so it runs on other people's Macs. macOS asks Apple about it the first
time, for which the Mac has to be online. A new build has to be signed and sent again. Check the files with `shasum -a 256 -c SHA256SUMS` here.
On other platforms build the plugin without the engine for offline board study.
