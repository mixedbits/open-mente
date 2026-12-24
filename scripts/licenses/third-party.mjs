// Writes licenses/THIRD_PARTY_LICENSES.txt: the packages the desktop app ships, with their licence texts. The app's
// bundle takes the whole licenses/ folder. Run it again (`pnpm licenses:generate`) when a dependency changes.
// Needs `pnpm install`, the math checker built (packages/checker/build.mjs), cargo, tar, and the network: for the
// notices of what is inside Bun and the checker's Python, and the standard text of a licence whose package has no file.
// It covers the computer it runs on, as the desktop build does, and lists some packages that don't ship (one the
// bundler leaves out, a Rust macro). resvg's crates are in a file of their own; the plugins carry their own notices.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = join(root, "licenses", "THIRD_PARTY_LICENSES.txt");
const LICENCE_FILE = /^(licen[cs]es?|copying|notice|unlicense|copyright)([-_.]|$)/i;

const run = (command, args) => execFileSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });

/** The licence files at the top of a package's folder, and those in a `licenses` folder there. */
function licenceTexts(dir) {
  return readdirSync(dir).filter((name) => LICENCE_FILE.test(name)).sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return readdirSync(path).sort().map((file) => join(path, file)).filter((file) => statSync(file).isFile());
    return /\.(js|ts|rs|json|html)$/i.test(name) ? [] : [path];
  }).map((path) => readFileSync(path, "utf8"));
}

async function fetched(url) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url);
    if (response.ok) return response;
    if (attempt === 4 || response.status < 500) throw new Error(`${url}: ${response.status}`);
    await new Promise((done) => setTimeout(done, attempt * 1000));
  }
}

const download = async (url) => (await fetched(url)).text();
const github = (path) => download(`https://raw.githubusercontent.com/${path}`);

const standardTexts = new Map();
function standardText(id) {
  if (!standardTexts.has(id)) {
    // Without its blank "Copyright (c) <year> <copyright holders>": the package's entry says who wrote it.
    standardTexts.set(id, github(`spdx/license-list-data/v3.27.0/text/${id}.txt`).then((text) => text.replace(/^Copyright \(c\) <year>.*\n/im, "")));
  }
  return standardTexts.get(id);
}

/** For a package without a licence file: the standard text, MIT's where the package offers a choice with it. */
async function textsFor(licence) {
  const ids = licence.replace(/[()]/g, "").split(/\s+(?:OR|AND|WITH)\s+|\s*\/\s*/);
  const chosen = ids.includes("MIT") && !/ AND /.test(licence) ? ["MIT"] : ids;
  return Promise.all(chosen.map(standardText));
}

/** Notices that npm packages without a licence file have elsewhere: in the README, or at the top of a source file. */
const NPM_NOTICES = {
  brotli: { files: ["dec/decode.js"], also: ["MIT", "Apache-2.0"] },
  "data-uri-to-buffer": { files: ["README.md"], also: [] },
  "javascript-natural-sort": { files: ["naturalSort.js"], also: ["MIT"] },
  "qrcode-generator": { files: ["qrcode.js"], also: ["MIT"] },
  seedrandom: { files: ["seedrandom.js", "lib/alea.js"], also: [] },
};

/** A README's licence section, or the comment a source file opens with. */
function noticeIn(path) {
  const text = readFileSync(path, "utf8");
  const notice = path.endsWith(".md") ? text.match(/^#* *licen[cs]e\b[^]*/im) : text.match(/^\s*(\/\*[^]*?\*\/|(\/\/.*\n)+)/);
  if (!notice) throw new Error(`${path} has no notice any more: bring NPM_NOTICES up to date`);
  return notice[0];
}

async function npmTexts(name, dir) {
  const texts = licenceTexts(dir);
  const known = NPM_NOTICES[name];
  if (texts.length > 0 || !known) return texts;
  return [...known.files.map((file) => noticeIn(join(dir, file))), ...(await Promise.all(known.also.map(standardText)))];
}

function npmPackages() {
  const listed = JSON.parse(run("pnpm", ["licenses", "list", "--prod", "--json", "--filter", "@openmente/gateway", "--filter", "@openmente/web"]));
  return Promise.all(Object.values(listed).flat().flatMap((pkg) => pkg.paths.map(async (path) => {
    const { version } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
    return { name: pkg.name, version, licence: pkg.license, by: pkg.author, source: pkg.homepage ?? `https://www.npmjs.com/package/${pkg.name}`, texts: await npmTexts(pkg.name, path) };
  })));
}

function rustPackages(crate, target) {
  const manifest = ["--locked", "--manifest-path", join(root, crate, "Cargo.toml")];
  const shipped = new Set(run("cargo", ["tree", ...manifest, "-e", "normal", "--target", target, "--prefix", "none", "-f", "{p}"])
    .split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")));
  const { packages } = JSON.parse(run("cargo", ["metadata", ...manifest, "--format-version", "1", "--filter-platform", target]));
  return packages.filter((pkg) => pkg.source && shipped.has(`${pkg.name} v${pkg.version}`)).map((pkg) => ({
    name: pkg.name,
    version: pkg.version,
    licence: pkg.license,
    by: pkg.authors.join(", "),
    source: `https://crates.io/crates/${pkg.name}/${pkg.version}`,
    texts: licenceTexts(dirname(pkg.manifest_path)),
  }));
}

/** The crates in the runtime componentize-py links into the checker's Python, seen in checker.cwasm's names. */
const PYTHON_RUNTIME_CRATES = [
  "anyhow", "bitflags", "futures-channel", "futures-core", "futures-task", "futures-util", "hashbrown", "libc", "memchr", "num-bigint", "num-integer",
  "num-traits", "once_cell", "pyo3", "pyo3-ffi", "rustc-demangle", "wit-dylib",
];

async function cratePackage({ name, version, licenses }) {
  const dir = mkdtempSync(join(tmpdir(), "openmente-crate-"));
  try {
    const archive = Buffer.from(await (await fetched(`https://static.crates.io/crates/${name}/${name}-${version}.crate`)).arrayBuffer());
    execFileSync("tar", ["-xzf", "-", "-C", dir], { input: archive });
    return { name, version, licence: licenses[0].expression, source: `https://crates.io/crates/${name}/${version}`, texts: licenceTexts(join(dir, `${name}-${version}`)) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/** What the math checker's Python is made of: SymPy, mpmath, CPython with its C libraries, and componentize-py's runtime. */
async function pythonPackages() {
  const checker = join(root, "packages", "checker");
  const lib = join(checker, "dist", "lib");
  const venv = join(checker, ".build", "venv");
  if (!existsSync(lib) || !existsSync(venv)) throw new Error("The math checker isn't built: run `node packages/checker/build.mjs --force` first");
  const libraries = readdirSync(join(lib, "0")).filter((name) => name.endsWith(".dist-info")).map((name) => {
    const [pkg, version] = name.replace(".dist-info", "").split("-");
    return { name: pkg, version, licence: "BSD-3-Clause", source: `https://pypi.org/project/${pkg}/${version}/`, texts: licenceTexts(join(lib, "0", name)) };
  });

  const site = process.platform === "win32" ? join(venv, "Lib", "site-packages") : join(venv, "lib", readdirSync(join(venv, "lib"))[0], "site-packages");
  const info = readdirSync(site).find((name) => /^componentize_py-.*\.dist-info$/.test(name));
  const { components } = JSON.parse(readFileSync(join(site, info, "sboms", "componentize-py.cyclonedx.json"), "utf8"));
  const crates = PYTHON_RUNTIME_CRATES.flatMap((name) => {
    const versions = components.filter((component) => component.name === name);
    if (versions.length === 0) throw new Error(`componentize-py no longer has ${name}: bring PYTHON_RUNTIME_CRATES up to date`);
    return versions;
  });

  const version = readFileSync(join(checker, "dist", "checker.cwasm"), "latin1").match(/(3\.\d+\.\d+) \(main, /)?.[1];
  if (!version) throw new Error("No Python version found in checker.cwasm");
  const cpython = `python/cpython/v${version}`;
  const hacl = (await github(`${cpython}/Modules/_hacl/Hacl_Hash_SHA2.c`)).match(/^\/\*[^]*?\*\//)[0];
  // The tag is the newest when this was written: the checker doesn't say which wasi-libc it has.
  const libc = "WebAssembly/wasi-libc/wasi-sdk-35";
  return [
    ...libraries,
    ...(await Promise.all(crates.map(cratePackage))),
    {
      name: "componentize-py (its runtime, with wit-dylib-ffi, wasip2 and wit-bindgen)",
      version: info.match(/-(.*)\.dist-info/)[1],
      licence: "Apache-2.0 WITH LLVM-exception",
      source: "https://github.com/bytecodealliance/componentize-py",
      texts: licenceTexts(join(site, info)),
    },
    {
      name: "CPython, its standard library and the libraries in it (expat, HACL*, libmpdec, mimalloc, zlib and others)",
      version,
      licence: "PSF-2.0, and those of the libraries",
      source: `https://github.com/python/cpython/tree/v${version}`,
      texts: [readFileSync(join(lib, "python", "LICENSE.txt"), "utf8"), await github(`${cpython}/Doc/license.rst`), await github(`${cpython}/Modules/expat/COPYING`), hacl],
    },
    {
      name: "wasi-libc (with musl and cloudlibc)",
      version: "",
      licence: "Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT, and those of its parts",
      source: "https://github.com/WebAssembly/wasi-libc",
      texts: await Promise.all(["LICENSE", "LICENSE-MIT", "LICENSE-APACHE-LLVM", "libc-top-half/musl/COPYRIGHT", "libc-bottom-half/cloudlibc/LICENSE"].map((file) => github(`${libc}/${file}`))),
    },
  ];
}

/** The licence files of the libraries Bun links, which its own notices only point to. */
const BUN_LIBRARIES = [
  "google/boringssl/HEAD/LICENSE", "google/brotli/HEAD/LICENSE", "libarchive/libarchive/HEAD/COPYING", "cloudflare/lol-html/HEAD/LICENSE",
  "litespeedtech/ls-hpack/HEAD/LICENSE", "litespeedtech/ls-qpack/HEAD/LICENSE", "litespeedtech/lsquic/HEAD/LICENSE", "litespeedtech/lsquic/HEAD/LICENSE.chrome",
  "microsoft/mimalloc/HEAD/LICENSE", "facebook/zstd/HEAD/LICENSE", "simdutf/simdutf/HEAD/LICENSE-MIT", "uNetworking/uSockets/HEAD/LICENSE",
  "zlib-ng/zlib-ng/HEAD/LICENSE.md", "c-ares/c-ares/HEAD/LICENSE.md", "unicode-org/icu/HEAD/LICENSE", "aklomp/base64/HEAD/LICENSE",
  "ebiggers/libdeflate/HEAD/COPYING", "libjpeg-turbo/libjpeg-turbo/HEAD/LICENSE.md", "libjpeg-turbo/libjpeg-turbo/HEAD/README.ijg", "randy408/libspng/HEAD/LICENSE",
  "webmproject/libwebp/HEAD/COPYING", "google/highway/HEAD/LICENSE", "jacobsandlund/uucode/HEAD/LICENSE.md",
];

/** The gateway is compiled with Bun, so the app carries Bun, and in it JavaScriptCore (LGPL). */
async function bun() {
  const { version } = JSON.parse(readFileSync(join(root, "apps/desktop/node_modules/bun/package.json"), "utf8"));
  const notices = await github(`oven-sh/bun/bun-v${version}/LICENSE.md`);
  const texts = await Promise.all([...["MIT", "LGPL-2.0-only", "LGPL-2.1-only"].map(standardText), ...BUN_LIBRARIES.map(github)]);
  return { name: "Bun", version, licence: "MIT, with parts under LGPL-2.0, LGPL-2.1 and others (listed in its notices)", source: `https://github.com/oven-sh/bun/tree/bun-v${version}`, texts: [notices, ...texts] };
}

const target = process.env.TAURI_TARGET_TRIPLE ?? run("rustc", ["-vV"]).match(/^host: (.+)$/m)[1];
const rustVersion = run("rustc", ["--version"]).split(" ")[1];
const found = [
  ...(await npmPackages()),
  ...rustPackages("apps/desktop/src-tauri", target),
  ...rustPackages("packages/checker", target),
  ...(await pythonPackages()),
  await bun(),
  { name: "Rust standard library", version: rustVersion, licence: "MIT OR Apache-2.0", by: "The Rust Project Developers", source: "https://github.com/rust-lang/rust", texts: [await standardText("MIT")] },
];
const packages = [...new Map(found.map((pkg) => [`${pkg.name} ${pkg.version} ${pkg.source}`, pkg])).values()]
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));

// Each different text is written once, and the packages point to it by number.
const texts = new Map();
const list = [];
for (const pkg of packages) {
  const standard = pkg.texts.length === 0;
  const numbers = (standard ? await textsFor(pkg.licence) : pkg.texts).map((text) => {
    const key = text.replace(/\s+/g, " ").trim();
    if (!texts.has(key)) texts.set(key, { number: texts.size + 1, text: text.replace(/\r\n?/g, "\n").trim() });
    return texts.get(key).number;
  });
  list.push([
    `${pkg.name} ${pkg.version}`.trim(),
    `  Licence: ${pkg.licence}`,
    `  Source: ${pkg.source}`,
    `  Text: ${[...new Set(numbers)].map((number) => `[${number}]`).join(" ")}${standard ? " (the standard text: the package has no licence file)" : ""}`,
    ...(pkg.by ? [`  By: ${pkg.by}`] : []),
  ].join("\n"));
}

const rule = "=".repeat(80);
writeFileSync(out, `Third-party licences

The software from other projects in the OpenMente desktop app (${target}), and its licences.
Written by scripts/licenses/third-party.mjs: don't edit it by hand. See also THIRD_PARTY_NOTICES.md.

${list.join("\n\n")}

${[...texts.values()].map(({ number, text }) => `${rule}\n[${number}]\n${rule}\n\n${text}`).join("\n\n")}
`);
console.log(`${packages.length} packages, ${texts.size} licence texts → ${out}`);
