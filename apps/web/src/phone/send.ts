import nacl from "tweetnacl";
import { b64, unb64, utf8, text } from "./encoding.ts";
import { linkId, deviceId, nextSeq } from "./link.ts";

export class LinkError extends Error {}

/** Requests on their way: the regular look for results waits while one is (an answer or a photo goes first, and its reply is the newer). */
let inFlight = 0;
/** Whether nothing is on its way to the computer. */
export const idle = () => inFlight === 0;

/** What the computer said no to, in words for the learner. A link that is over is a LinkError: there is nothing more to do here. */
function refused(value: { error?: string }) {
  if (value.error === "other_device") throw new LinkError("This link is already in use on another phone. If that isn't yours, stop the link on your computer and open a new one.");
  if (value.error === "ended") throw new LinkError("There is nothing left to answer here. Open a new link on your computer.");
  if (value.error === "bad_answer") throw new Error("That answer doesn't fit the question. Choose again.");
  if (value.error === "busy") throw new Error("Your computer is busy with that already. Wait a moment.");
  if (value.error === "limit") throw new Error("That's as many answers as this link grades. Submit the rest on your computer.");
  if (value.error === "too_soon") throw new Error("One moment: wait a few seconds between answers.");
  if (value.error === "grading") throw new Error((value as { message?: string }).message || "It couldn't be graded. Try again.");
  if (value.error === "bad_photo") throw new Error("That photo couldn't be used. Try taking it again.");
  if (value.error === "too_many_photos") throw new Error("This link already has as many photos as it takes. Take one back first.");
  if (value.error === "no_photo") throw new Error("That photo isn't on your computer any more. Take it again.");
  if (value.error === "tutor_limit") throw new Error("That's as many photos as this link asks your tutor about. Ask the rest on your computer.");
  if (value.error === "note_limit") throw new Error("That's as many photos as this link keeps. Add the rest on your computer.");
  if (value.error === "page_limit") throw new Error("That's as many pages as this link sends. Add the rest on your computer.");
  if (value.error === "pages_waiting") throw new Error("Your computer hasn't taken the last pages yet. Open the assignment you are adding there.");
  if (value.error === "note") throw new Error((value as { message?: string }).message || "It couldn't be kept. Try again.");
  if (value.error === "tutor") throw new Error((value as { message?: string }).message || "Your tutor couldn't answer. Try again.");
  if (value.error === "read_limit") throw new Error("That's as many photos as this link reads. Read the rest on your computer.");
  if (value.error === "no_vision") throw new Error("Your grading model can't see pictures. Read the photo into text instead, or type your answer.");
  if (value.error === "not_photo") throw new Error("This one can't be graded from a photo. Type your answer, or read the photo into text.");
  if (value.error === "reading") throw new Error((value as { message?: string }).message || "It couldn't be read. Try again.");
  if (value.error) throw new Error("Your computer didn't accept that.");
}

export async function send<T>(key: Uint8Array, request: Record<string, unknown>): Promise<T> {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const seq = nextSeq();
  // "c": from the phone. The computer's replies say "s" and which request they answer.
  const sealed = nacl.secretbox(utf8.encode(JSON.stringify({ ...request, dir: "c", device: deviceId(), seq })), nonce, key);
  let res: Response;
  inFlight++;
  try {
    res = await fetch(`/p/${linkId}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n: b64(nonce), c: b64(sealed) }) });
  } catch {
    inFlight--;
    throw new Error("Couldn't reach your computer. Check that this phone is on the same Wi-Fi and that OpenMente is open.");
  }
  inFlight--;
  if (res.status === 410) throw new LinkError("This link has ended. Open a new one on your computer.");
  if (res.status === 429) throw new Error("Too many requests at once. Wait a few seconds and try again.");
  if (!res.ok) throw new Error("Your computer didn't accept that. Scan the code again on your computer.");
  const { n, c } = (await res.json()) as { n: string; c: string };
  const plain = nacl.secretbox.open(unb64(c), unb64(n), key);
  // Only the computer has the key: a reply that doesn't open with it didn't come from the computer.
  if (!plain) throw new Error("The reply couldn't be read. Scan the code again on your computer.");
  const value = JSON.parse(text.decode(plain)) as T & { error?: string; dir?: string; re?: number };
  // It must be the computer's reply to this very request: not an earlier reply, and not a request sent back.
  if (!value || value.dir !== "s" || value.re !== seq) throw new Error("The reply couldn't be read. Scan the code again on your computer.");
  refused(value);
  return value;
}
