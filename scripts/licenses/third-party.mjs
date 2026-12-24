// Writes licenses/THIRD_PARTY_LICENSES.txt: every package the desktop app ships, with its licence texts. The app's
// bundle takes the whole licenses/ folder. Run it again (`pnpm licenses:generate`) when a dependency changes.
// Needs `pnpm install`, the math checker built (packages/checker/build.mjs), cargo, and the network: for Bun's own
// notices, and the standard text of a licence whose package came without a file.
// It covers the computer it runs on, as the desktop build does, and lists some packages that don't ship (one the
// bundler leaves out, a Rust macro). resvg's crates are in a file of their own; the plugins carry their own notices.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url);
    if (response.ok) return response.text();
    if (attempt === 4 || response.status < 500) throw new Error(`${url}: ${response.status}`);
    await new Promise((done) => setTimeout(done, attempt * 1000));
  }
}

const standardTexts = new Map();
function standardText(id) {
  if (!standardTexts.has(id)) standardTexts.set(id, download(`https://raw.githubusercontent.com/spdx/license-list-data/v3.27.0/text/${id}.txt`));
  return standardTexts.get(id);
}

/** For a package without a licence file: the standard text, MIT's where the package offers a choice with it. */
async function textsFor(licence) {
  const ids = licence.replace(/[()]/g, "").split(/\s+(?:OR|AND|WITH)\s+|\s*\/\s*/);
  const chosen = ids.includes("MIT") && !/ AND /.test(licence) ? ["MIT"] : ids;
  return Promise.all(chosen.map(standardText));
}

function npmPackages() {
  const listed = JSON.parse(run("pnpm", ["licenses", "list", "--prod", "--json", "--filter", "@openmente/gateway", "--filter", "@openmente/web"]));
  return Object.values(listed).flat().flatMap((pkg) => pkg.paths.map((path) => {
    const { version } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
    return { name: pkg.name, version, licence: pkg.license, by: pkg.author, source: pkg.homepage ?? `https://www.npmjs.com/package/${pkg.name}`, texts: licenceTexts(path) };
  }));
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

function pythonPackages() {
  const lib = join(root, "packages", "checker", "dist", "lib");
  if (!existsSync(lib)) throw new Error("The math checker isn't built: run `node packages/checker/build.mjs` first");
  const libraries = readdirSync(join(lib, "0")).filter((name) => name.endsWith(".dist-info")).map((name) => {
    const [pkg, version] = name.replace(".dist-info", "").split("-");
    return { name: pkg, version, licence: "BSD-3-Clause", source: `https://pypi.org/project/${pkg}/${version}/`, texts: licenceTexts(join(lib, "0", name)) };
  });
  const python = { name: "CPython and its standard library", version: "", licence: "PSF-2.0", source: "https://www.python.org", texts: [readFileSync(join(lib, "python", "LICENSE.txt"), "utf8")] };
  return [...libraries, python];
}

/** The gateway is compiled with Bun, so the app carries Bun, and in it JavaScriptCore (LGPL). */
async function bun() {
  const { version } = JSON.parse(readFileSync(join(root, "apps/desktop/node_modules/bun/package.json"), "utf8"));
  const notices = await download(`https://raw.githubusercontent.com/oven-sh/bun/bun-v${version}/LICENSE.md`);
  const texts = await Promise.all(["MIT", "LGPL-2.0-only", "LGPL-2.1-only"].map(standardText));
  return { name: "Bun", version, licence: "MIT, with parts under LGPL-2.0, LGPL-2.1 and others (listed in its notices)", source: `https://github.com/oven-sh/bun/tree/bun-v${version}`, texts: [notices, ...texts] };
}

const target = process.env.TAURI_TARGET_TRIPLE ?? run("rustc", ["-vV"]).match(/^host: (.+)$/m)[1];
const rustVersion = run("rustc", ["--version"]).split(" ")[1];
const found = [
  ...npmPackages(),
  ...rustPackages("apps/desktop/src-tauri", target),
  ...rustPackages("packages/checker", target),
  ...pythonPackages(),
  await bun(),
  { name: "Rust standard library", version: rustVersion, licence: "MIT OR Apache-2.0", source: "https://github.com/rust-lang/rust", texts: [] },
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
    ...(standard && pkg.by ? [`  By: ${pkg.by}`] : []),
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
