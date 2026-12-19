// Runs `tauri build` (with any arguments given) with the Rust flags for a binary the app ships, so the desktop app
// doesn't carry the build user's home folder in its source paths.
import { execFileSync } from "node:child_process";
import { shippedRustFlags } from "../../../packages/checker/build.mjs";

execFileSync("tauri", ["build", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: shippedRustFlags() },
});
