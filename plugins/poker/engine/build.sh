#!/bin/sh
# Builds the solver for every system it is offered on, from a Mac: engine/build.sh /path/to/GTOpen
# Needs Rust with the targets below, and zig and cargo-zigbuild (both come from pip: `pip install ziglang cargo-zigbuild`).
set -e
here=$(cd "$(dirname "$0")" && pwd)
cd "$1"
gtopen=$(pwd -P)
cp "$here/holdem.rs" crates/solver/src/bin/
export MACOSX_DEPLOYMENT_TARGET=11.0
# zig refuses the date that mimalloc's source has in it.
export CFLAGS_x86_64_pc_windows_gnu=-Wno-error=date-time

build() { # platform, target, processor, cargo's command, file
  # Paths of this computer stay out of the program.
  RUSTFLAGS="-C target-cpu=$3 -C strip=symbols --remap-path-prefix=$HOME=. --remap-path-prefix=$gtopen=." \
    cargo "$4" --release --locked -p solver --bin holdem --target "$2"
  mkdir -p "$here/$1"
  cp "${CARGO_TARGET_DIR:-target}/$2/release/$5" "$here/$1/$5"
}
build darwin-arm64 aarch64-apple-darwin apple-m1 build holdem
build linux-x64 x86_64-unknown-linux-musl x86-64-v3 zigbuild holdem
build linux-arm64 aarch64-unknown-linux-musl generic zigbuild holdem
build win32-x64 x86_64-pc-windows-gnu x86-64-v3 zigbuild holdem.exe
codesign -s - -f "$here/darwin-arm64/holdem" # enough to run it on the same computer
