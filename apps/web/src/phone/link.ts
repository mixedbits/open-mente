import nacl from "tweetnacl";
import { b64, unb64 } from "./encoding.ts";

/** Something kept on this phone for this link; a private window may refuse, and then it lasts as long as the page. */
const memory = new Map<string, string>();
const keep = {
  get(name: string): string | null {
    try {
      return localStorage.getItem(name) ?? memory.get(name) ?? null;
    } catch {
      return memory.get(name) ?? null;
    }
  },
  set(name: string, value: string) {
    memory.set(name, value);
    try {
      localStorage.setItem(name, value);
    } catch {
      // Kept for this page only.
    }
  },
};

export const linkId = location.pathname.split("/")[2] ?? "";
/** The key from the QR code: read once, kept for this link on this phone, and taken out of the address bar. */
export function linkKey(): Uint8Array | null {
  const fromHash = location.hash.slice(1);
  if (fromHash) {
    keep.set(`om-phone-key:${linkId}`, fromHash);
    history.replaceState(null, "", location.pathname);
  }
  const saved = keep.get(`om-phone-key:${linkId}`);
  try {
    const key = saved ? unb64(saved) : null;
    return key && key.length === nacl.secretbox.keyLength ? key : null;
  } catch {
    return null;
  }
}
/** This phone, to the link: the first phone to use a link is the only one it answers. */
export function deviceId(): string {
  const name = `om-phone-device:${linkId}`;
  const had = keep.get(name);
  if (had) return had;
  const made = b64(nacl.randomBytes(24));
  keep.set(name, made);
  return made;
}
/** Each request is numbered higher than the last, so one that is recorded and sent again is refused. */
export function nextSeq(): number {
  const name = `om-phone-seq:${linkId}`;
  const seq = Math.max(Date.now(), Number(keep.get(name) ?? 0) + 1);
  keep.set(name, String(seq));
  return seq;
}
