/** Bytes as text and back: what is sent is sealed bytes, written as base64. */

/** Base64 of bytes, a piece at a time: a photo is too long to hand over in one go. */
export function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
export const b64 = (b: Uint8Array) => base64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const utf8 = new TextEncoder();
export const text = new TextDecoder();
