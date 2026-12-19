// Builds the math checker into dist/, unless it is already built from these sources:
//   dist/openmente-checker[.exe]  the Rust host (wasmtime, without its compiler)
//   dist/checker.cwasm            CPython for WASI with SymPy and the checks loaded (a snapshot), compiled ahead of time
//   dist/lib/python/              the Python standard library, read-only to the checker
//   dist/lib/0/                   SymPy, mpmath and the checks, read-only to the checker
// Needs cargo and Python 3.10 or later (for componentize-py, which builds the snapshot). `--force` rebuilds.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const work = join(here, ".build");
const dist = join(here, "dist");
const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";

/** The files the build is made from; a change in any of them means building again. */
const SOURCES = ["build.mjs", "Cargo.toml", "Cargo.lock", "src/main.rs", "checker.wit", "requirements-build.txt", "requirements-lib.txt", "tools/stdlib_dump.py"];

function sourcesHash() {
  const hash = createHash("sha256");
  const python = readdirSync(join(here, "python")).filter((name) => name.endsWith(".py")).sort().map((name) => `python/${name}`);
  for (const file of [...SOURCES, ...python]) {
    hash.update(file);
    hash.update(readFileSync(join(here, file)));
  }
  return hash.digest("hex");
}

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: "inherit", ...options });
}

function venvTool(name) {
  return join(work, "venv", windows ? "Scripts" : "bin", `${name}${exe}`);
}

/** componentize-py, from a virtual environment of its own, installed from pinned and hashed wheels. */
function installBuildTools() {
  if (!existsSync(venvTool("python"))) {
    run(process.env.PYTHON ?? (windows ? "python" : "python3"), ["-m", "venv", join(work, "venv")]);
  }
  run(venvTool("python"), ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--require-hashes", "--only-binary=:all:", "-r", join(here, "requirements-build.txt")]);
}

function componentize(args) {
  run(venvTool("componentize-py"), ["-d", join(here, "checker.wit"), "-w", "checker", ...args]);
}

/** Removes every folder with one of these names under root. */
function removeFolders(root, names) {
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (!statSync(path).isDirectory()) continue;
    if (names.includes(name)) rmSync(path, { recursive: true, force: true });
    else removeFolders(path, names);
  }
}

/** SymPy, mpmath and the checks, with the bindings componentize-py writes for them. */
function stageLibrary(site) {
  run(venvTool("python"), ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--require-hashes", "--only-binary=:all:", "--no-deps", "--target", site, "-r", join(here, "requirements-lib.txt")]);
  for (const extra of ["bin", "share", "isympy.py"]) rmSync(join(site, extra), { recursive: true, force: true });
  removeFolders(site, ["tests", "benchmarks"]);
  for (const name of readdirSync(join(here, "python"))) {
    if (name.endsWith(".py")) cpSync(join(here, "python", name), join(site, name));
  }
  componentize(["bindings", site]);
}

/** The standard library componentize-py builds with, copied out by a throwaway component (tools/stdlib_dump.py). */
function stageStandardLibrary(out) {
  const dump = join(work, "dump");
  rmSync(dump, { recursive: true, force: true });
  mkdirSync(dump, { recursive: true });
  cpSync(join(here, "tools", "stdlib_dump.py"), join(dump, "stdlib_dump.py"));
  writeFileSync(join(dump, "out.txt"), "stdlib");
  componentize(["bindings", dump]);
  componentize(["componentize", "-p", dump, "stdlib_dump", "-o", join(dump, "dump.wasm")]);
  cpSync(join(dump, "stdlib"), out, { recursive: true, preserveTimestamps: true });
}

/**
 * Rust flags for a binary the app ships (this checker, the desktop app): whatever is set already, and the paths of its
 * sources (the cargo registry, the toolchain, this repository) written as /cargo, /rustup and /src, so the binary
 * doesn't carry the build user's home folder. For CARGO_ENCODED_RUSTFLAGS.
 */
export function shippedRustFlags() {
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
  const sysroot = execFileSync("rustc", ["--print", "sysroot"], { encoding: "utf8" }).trim();
  const repoRoot = resolve(here, "..", "..");
  const remaps = [`${cargoHome}=/cargo`, `${sysroot}=/rustup`, `${repoRoot}=/src`].map((remap) => `--remap-path-prefix=${remap}`);
  // CARGO_ENCODED_RUSTFLAGS (flags separated by \x1f) takes paths with spaces, and wins over RUSTFLAGS.
  let existing = [];
  if (process.env.CARGO_ENCODED_RUSTFLAGS) existing = process.env.CARGO_ENCODED_RUSTFLAGS.split("\x1f");
  else if (process.env.RUSTFLAGS) existing = process.env.RUSTFLAGS.trim().split(/\s+/);
  return [...existing, ...remaps].join("\x1f");
}

/** Builds the host; the `compiler` feature adds the `compile` mode (and Cranelift), for this build only. */
function buildHost(features = []) {
  // Its own target folder, so a CARGO_TARGET_DIR set for the desktop build doesn't move the binary.
  const targetDir = join(here, "target");
  run("cargo", ["build", "--release", "--locked", "--manifest-path", join(here, "Cargo.toml"), "--target-dir", targetDir, ...features], {
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: shippedRustFlags() },
  });
  return join(targetDir, "release", `openmente-checker${exe}`);
}

export function buildChecker({ force = false } = {}) {
  const stamp = join(dist, "sources.sha256");
  const hash = sourcesHash();
  if (!force && existsSync(stamp) && readFileSync(stamp, "utf8") === hash) return dist;
  console.log("Building the math checker (first time: a few minutes)…");
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(join(dist, "lib"), { recursive: true });
  installBuildTools();
  // The library is staged where it ships, so the snapshot's paths are the ones the checker sees.
  const site = join(dist, "lib", "0");
  stageLibrary(site);
  stageStandardLibrary(join(dist, "lib", "python"));
  const wasm = join(work, "checker.wasm");
  componentize(["componentize", "-p", site, "checker_app", "-o", wasm]);
  // What was compiled while the snapshot was taken is in the snapshot already.
  removeFolders(site, ["__pycache__"]);
  // Compiled here, with the compiler build; what ships is the build without a compiler, which only loads it.
  const compiler = buildHost(["--features", "compiler"]);
  run(compiler, ["compile", wasm, join(dist, "checker.cwasm")]);
  const host = buildHost();
  cpSync(host, join(dist, `openmente-checker${exe}`));
  writeFileSync(stamp, hash);
  console.log(`math checker → ${dist}`);
  return dist;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  buildChecker({ force: process.argv.includes("--force") });
}
