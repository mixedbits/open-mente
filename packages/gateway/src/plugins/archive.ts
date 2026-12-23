import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { LEFT_BY_SYSTEMS, NAME } from "./official.ts";

/**
 * A plugin's folder as one file to download: a gzipped tar of plain files and nothing else. It is opened by the app
 * itself rather than by a program that also makes links, devices and paths that climb out: whatever isn't a plain file with a
 * plain name makes the whole of it refused, before anything is written.
 */

const BLOCK = 512;
const MOST_FILES = 2000;
const MOST_BYTES = 410 * 1024 * 1024;

interface Entry {
  name: string;
  bytes: Buffer;
  /** Whether it is a program, which a system has to be told. */
  runs: boolean;
}

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

function checksum(header: Buffer): number {
  // Its own field counts as spaces.
  return header.reduce((sum, byte, k) => sum + (k >= 148 && k < 156 ? 32 : byte), 0);
}

export function pack(entries: readonly Entry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const { name, bytes, runs } of entries) {
    if (Buffer.byteLength(name) > 99) throw new Error(`"${name}" is too long a name for an archive`);
    const header = Buffer.alloc(BLOCK);
    header.write(name, 0);
    header.write(octal(runs ? 0o755 : 0o644, 8), 100);
    header.write(octal(0, 8) + octal(0, 8), 108);
    header.write(octal(bytes.length, 12) + octal(0, 12), 124);
    header.write("0", 156);
    header.write("ustar\x0000", 257);
    header.write(octal(checksum(header), 7), 148);
    header.write(" ", 155);
    blocks.push(header, bytes, Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(2 * BLOCK)]), { level: 9 });
}

export async function packFolder(given: string): Promise<Buffer> {
  const folder = resolve(given);
  const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && !LEFT_BY_SYSTEMS.has(entry.name))
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/")).sort();
  return pack(await Promise.all(names.map(async (name) => {
    const file = join(folder, name);
    return { name, bytes: await readFile(file), runs: ((await stat(file)).mode & 0o100) !== 0 };
  })));
}

/** The files in an archive; throws for anything but plain files with plain names, each once. */
export function unpack(archive: Buffer): Entry[] {
  const tar = gunzipSync(archive, { maxOutputLength: MOST_BYTES });
  const entries: Entry[] = [];
  const seen = new Set<string>();
  let at = 0;
  while (at + BLOCK <= tar.length) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) return entries;
    const text = (from: number, length: number): string => header.subarray(from, from + length).toString("latin1").replace(/\0.*$/s, "");
    const number = (from: number, length: number): number => {
      const digits = text(from, length).trim();
      if (!/^[0-7]{1,11}$/.test(digits)) throw new Error("the archive is damaged");
      return Number.parseInt(digits, 8);
    };
    if (number(148, 8) !== checksum(header)) throw new Error("the archive is damaged");
    const [name, size, type] = [text(0, 100), number(124, 12), text(156, 1)];
    // A longer name is written in a second field, which a plugin's never needs.
    if ((type !== "0" && type !== "") || text(345, 155) !== "" || !NAME.safeParse(name).success) throw new Error("the archive has something in it that isn't a plain file");
    // Two names that differ only in capitals are one file on most Macs and on Windows.
    if (seen.has(name.toLowerCase()) || entries.length >= MOST_FILES) throw new Error("the archive has a file twice, or too many");
    seen.add(name.toLowerCase());
    const start = at + BLOCK;
    if (start + size > tar.length) throw new Error("the archive is cut short");
    entries.push({ name, bytes: tar.subarray(start, start + size), runs: (number(100, 8) & 0o100) !== 0 });
    at = start + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new Error("the archive is cut short");
}

/** Writes an archive's files into a new folder, which must not be there yet. */
export async function unpackInto(archive: Buffer, folder: string): Promise<void> {
  const entries = unpack(archive);
  await mkdir(folder);
  for (const { name, bytes, runs } of entries) {
    const file = join(folder, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: "wx" });
    await chmod(file, runs ? 0o755 : 0o644);
  }
}
