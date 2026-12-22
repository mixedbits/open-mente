import { ApiError, call, send, sendAs } from "./http.ts";
import { withToken } from "./token.ts";

/** An answer typed on the phone for one of a lesson's questions: a draft until it is submitted on the computer. */
export interface PhoneDraft {
  key: string;
  text: string;
  at: string;
}
/** A link for answering a lesson from a phone: its QR code as rows of dark and light squares. */
export interface PhoneLink {
  url: string;
  qr: boolean[][];
  expiresAt: string;
}
/**
 * Where a phone link's routes are (PH7): `target` is the page's own address, a lesson's (`/api/sessions/<id>`), a
 * concept's practice page (`/api/concepts/<id>/practice`) or a worksheet's (`/api/worksheets/<id>`).
 */
const phonePath = (target: string) => `${target}/phone`;
/** `ask`: a question for the phone to open at (PH12); it never goes into the link's address. */
export const openPhoneLink = (target: string, ask?: string) => send<PhoneLink>("POST", phonePath(target), ask ? { ask } : {});
/** A photo of handwritten work the phone sent for a question: kept on the computer only until it is read and confirmed. */
export interface PhonePhoto {
  key: string;
  at: string;
  bytes: number;
}
export const phoneStatus = (target: string) =>
  call<{ open: true; connected: boolean; expiresAt: string; drafts: PhoneDraft[]; photos?: PhonePhoto[]; /** Answers the phone had graded (PH4). */ graded?: number; /** The question asked of the phone, until it is answered (PH12). */ asked?: string | null; /** Questions the phone put to the lesson's tutor with a photo (PT1). */ tutorAsks?: number; /** Beside practice or a worksheet (PT1b): the turns asked from the phone, for the page's tutor to show. */ tutorTurns?: { question: string; reply: string }[]; /** Photos of notes the phone kept in the notebook, and the note the last went to (PT2). */ noted?: number; lastNote?: number | null; /** What a photo can be used for here (PH9): read by the tutor's model, graded by the grader's. */ sees?: PhoneSees } | { open: false }>(phonePath(target));
/** Whether the tutor's models can read a photo into text, and the grader's grade one as it is (PH9): only models that can see pictures. */
export interface PhoneSees {
  read: boolean;
  grade: boolean;
}
/** Grade a question's photo as it is (PH9): the grader's model reads it and grades it in one call. */
export const submitPhonePhoto = (target: string, key: string) =>
  send<{ result: { score: number; correct: boolean | null; feedback: string | null }; status: Awaited<ReturnType<typeof discardPhonePhoto>> }>("POST", `${phonePath(target)}/submit/${encodeURIComponent(key)}`, {});
/** Where the computer shows a question's photo from (this computer only). */
export const phonePhotoUrl = (target: string, key: string, at: string) => withToken(`${phonePath(target)}/photo/${encodeURIComponent(key)}?at=${encodeURIComponent(at)}`);
/** Have the photo read: what is written in it, as text and formulas, copied and not corrected. One model call. */
export const readPhonePhoto = (target: string, key: string) => send<{ text: string; /** Which photo was read. */ at: string | null }>("POST", `${phonePath(target)}/read/${encodeURIComponent(key)}`, {});
/** Forget the photo the learner was shown (`at`); the reply is what the phone has sent, as it is now. */
export const discardPhonePhoto = (target: string, key: string, at: string) =>
  sendAs<{ open: true; connected: boolean; expiresAt: string; drafts: PhoneDraft[]; photos?: PhonePhoto[] } | { open: false }>("DELETE", `${phonePath(target)}/photo/${encodeURIComponent(key)}`, { at });
/** Forget a draft that was used here (HW1c), if it is still that one (`at`). */
export const discardPhoneDraft = (target: string, key: string, at: string) => sendAs<Awaited<ReturnType<typeof discardPhonePhoto>>>("DELETE", `${phonePath(target)}/draft/${encodeURIComponent(key)}`, { at });
/** A photo the phone sent, as its bytes. */
export async function phonePhotoBytes(target: string, key: string, at: string): Promise<Uint8Array> {
  const res = await fetch(phonePhotoUrl(target, key, at));
  if (!res.ok) throw new ApiError(`That photo couldn't be fetched (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}
/** Ask for one question to be answered on the phone (PH12): the phone scrolls to it. The reply is the link's status. */
export const askPhoneQuestion = (target: string, key: string) =>
  sendAs<{ open: true; connected: boolean; expiresAt: string; drafts: PhoneDraft[]; photos?: PhonePhoto[]; asked?: string | null } | { open: false }>("POST", `${phonePath(target)}/ask/${encodeURIComponent(key)}`, {});
export const closePhoneLink = (target: string) => sendAs<{ open: false }>("DELETE", phonePath(target), {});
