// Builds the math checker into dist/, unless it is already built from these sources:
//   dist/openmente-checker[.exe]  the Rust host (wasmtime, without its compiler)
//   dist/checker.cwasm            CPython for WASI with SymPy and the checks loaded (a snapshot), compiled ahead of time
//   dist/lib/python/              the Python standard library (less what the sandbox can't use), read-only to the checker
//   dist/lib/0/                   SymPy (less what no check reaches), mpmath and the checks, read-only to the checker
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
const SOURCES = ["build.mjs", "Cargo.toml", "Cargo.lock", "src/main.rs", "src/jail.rs", "checker.wit", "requirements-build.txt", "requirements-lib.txt", "tools/stdlib_dump.py"];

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

/**
 * Parts of SymPy no check reaches: neither `import sympy`, the checks nor what they call imports them (seen by
 * recording the modules loaded while the gateway's tests and a sweep of checks ran in the checker). Whole packages are
 * named, so what a newer SymPy adds is kept unless listed. Kept on purpose: `sympy.physics.units` (science checks),
 * `sympy.stats` (statistics, PS1) and `sympy.vector` (multivariable calculus). A check that reaches a part left out fails with ModuleNotFoundError.
 */
const SYMPY_LEFT_OUT = [
  "sympy/categories",
  "sympy/crypto",
  "sympy/diffgeom",
  "sympy/holonomic",
  "sympy/liealgebras",
  "sympy/sandbox",
  "sympy/testing",
  "sympy/unify",
  // Parsers for other notations; checks read math with sympy_parser only.
  "sympy/parsing/autolev",
  "sympy/parsing/c",
  "sympy/parsing/fortran",
  "sympy/parsing/latex",
  "sympy/physics/biomechanics",
  "sympy/physics/continuum_mechanics",
  "sympy/physics/control",
  "sympy/physics/hep",
  "sympy/physics/mechanics",
  "sympy/physics/optics",
  "sympy/physics/quantum",
  // Modules of sympy.physics that import sympy.physics.quantum: they go with it.
  "sympy/physics/paulialgebra.py",
  "sympy/physics/pring.py",
  "sympy/physics/qho_1d.py",
  "sympy/physics/vector",
  // Compiling generated C or Fortran, and MathML style sheets.
  "sympy/utilities/_compilation",
  "sympy/utilities/mathml/data",
];

/**
 * Parts of the standard library for what the sandbox doesn't have (the network, mail, other processes, a terminal, a
 * folder it can write to); none is imported by SymPy or the checks. What a learner's program might use (sqlite3 in
 * memory, xml, unittest, urllib.parse, http's status codes, …) is kept.
 */
const STDLIB_LEFT_OUT = [
  "asyncio",
  "ctypes",
  "curses",
  "dbm",
  "email",
  "multiprocessing",
  "wsgiref",
  "xmlrpc",
  "ftplib.py",
  "imaplib.py",
  "mailbox.py",
  "poplib.py",
  "smtplib.py",
  "socketserver.py",
  "webbrowser.py",
  "antigravity.py",
  // The interactive prompt, a turtle window, the sampling profiler (it attaches to other processes), new environments.
  "_pyrepl",
  "turtle.py",
  "profiling/sampling",
  "venv",
  // The files CPython was built from, not Python.
  "config-3.15-wasm32-wasi",
];

/**
 * Removes these files and folders, given relative to root. One that isn't there stops the build: a list gone out of
 * date (a package renamed, a new Python version) is seen, rather than quietly shipping what it named.
 */
function removePaths(root, paths) {
  for (const path of paths) {
    const full = join(root, path);
    if (!existsSync(full)) throw new Error(`${full} is listed to be left out but isn't there: bring the list up to date`);
    rmSync(full, { recursive: true });
  }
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
  removePaths(site, SYMPY_LEFT_OUT);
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
  removePaths(out, STDLIB_LEFT_OUT);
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
