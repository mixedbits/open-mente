import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, resolve } from "node:path";
import qrcode from "qrcode-generator";
import nacl from "tweetnacl";
import { resolveStaticPath } from "../server.ts";
import { figuresFor, type KeptFigure, type PhoneFigure } from "./figures.ts";

/**
 * Answering a lesson's questions from a phone (PH1, D78). The gateway itself only listens on this
 * computer. While a link is open, a second, small server listens on the local network and serves
 * three things: the phone page, the page's own script files, and one encrypted endpoint per link.
 * Nothing else of the app is reachable through it.
 *
 * A link is for one lesson. Its address holds a random id; the key that everything is encrypted
 * with travels only in the QR code (after the "#", which a browser never sends), so someone
 * listening on the network sees neither the questions nor the answers, and can't send any. The
 * first phone to use a link is the only one it answers. Submit on the phone grades an answer there
 * (PH4); a photo of handwritten work is read into text, on the phone or the computer, for the
 * learner to check before it is used as an answer (PH2, PH5).
 */

/** A question as the phone shows it: no solution, rubric or hint goes with it. */
export interface PhoneQuestion {
  /** Which answer box on the computer it belongs to: "check:0", "item:<id>", "teach". */
  key: string;
  group: string;
  /** Markdown with LaTeX, as the lesson shows it. */
  prompt: string;
  /** Whether it can be answered on the phone; otherwise it is answered on the computer. */
  typed: boolean;
  /** How it is answered on the phone (PH3): written text, one of `options`, or `options` put in order. */
  answer?: "text" | "choice" | "order";
  /** The options to choose from, or the events to put in order. */
  options?: string[];
  /** How it went, once it was graded (on the phone or the computer): shown on the phone (PH3, PH4). */
  result?: { score: number; correct: boolean | null; feedback?: string | null } | null;
  /** Submit on the phone grades it at once (PH4); otherwise what is sent is a draft for the computer. */
  gradable?: boolean;
  /** Graded by a model (it costs a call; the phone shows the estimate), or checked by code. */
  byModel?: boolean;
  /** Answered with the steps and the answer together, graded on both (PW2): a practice problem in math or science. */
  worked?: boolean;
  /**
   * Can be graded from a photo of handwritten work (PH9): a lesson's written check question, or a worked problem. Sent
   * to the phone only when the grading model can see pictures.
   */
  photo?: boolean;
  /**
   * A question of a checkpoint or starting-point check that is open (PH11): answered once, and how it went is shown only
   * when it is finished on the computer. `answered`: it has been.
   */
  exam?: boolean;
  answered?: boolean;
  /** The geometry figures, sketches and figure blocks in its prompt, drawn here (GM2, SK2, FE4): set as it is sent to the phone; one the phone keeps is named only. */
  figures?: (PhoneFigure | KeptFigure)[];
}

/**
 * Grading an answer sent from the phone, as Submit on the computer would (PH4). `recorded`: an exam's answer, kept
 * with its grade held back until the exam is finished (PH11).
 */
export type PhoneSubmit = (sessionId: string, question: PhoneQuestion, text: string, /** Graded from this photo instead of `text` (PH9). */ photo?: Buffer) => Promise<{ score: number; correct: boolean | null; feedback: string | null; recorded?: boolean }>;

/**
 * Asking the lesson's tutor about a photo of the learner's work (PT1), as Send in the tutor on the computer would: the
 * turn is the lesson's, shown there too. The reply, once it has been written.
 */
export type PhoneTutor = (sessionId: string, question: string, photo: Buffer, graded: boolean) => Promise<{ reply: string }>;

/**
 * Keeping a photo of the learner's notes in the goal's notebook (PT2): a new note from the lesson, or one more page of a
 * note this link made. Its id, and how many pages it has.
 */
export type PhoneNote = (sessionId: string, photo: Buffer, title: string, noteId: number | null) => { noteId: number; pages: number };

/** Reading a question's photo into text, as Read my handwriting on the computer would (PH5): what was read, and which photo it was. */
export type PhoneRead = (sessionId: string, key: string) => Promise<{ text: string; at: string | null }>;

export interface PhoneDraft {
  key: string;
  text: string;
  at: string;
}

/** A photo of handwritten work sent for a question (PH2). Kept in memory only, until it is read and confirmed, replaced, or the link ends. */
export interface PhonePhoto {
  key: string;
  at: string;
  bytes: number;
}

interface Link {
  id: string;
  key: Uint8Array;
  sessionId: string;
  title: string;
  expiresAt: number;
  /** The phone it answers: set by the first one that opens it. */
  device: string | null;
  /** The highest request number seen: an old request sent again is refused. */
  seq: number;
  /** When its recent refused requests came, to slow a flood of them down. */
  recent: number[];
  drafts: Map<string, PhoneDraft>;
  photos: Map<string, { data: Buffer; at: string }>;
  /** How many answers the phone has had graded: the computer reads the lesson again when it changes. */
  graded: number;
  /** Questions being graded now: one at a time each. */
  grading: Set<string>;
  /** Answers graded from the phone, by question, and when the last one was asked for: grading costs, so it is capped. */
  submits: Map<string, number>;
  lastSubmit: number;
  /** Photos read on the phone (PH5), each question's by when that photo arrived: it is forgotten once the answer made from it is sent. */
  read: Map<string, string>;
  /** How many photos the phone has had read (each costs a model call), and whether one is being read now. */
  reads: number;
  reading: boolean;
  lastSeen: number | null;
  /**
   * The question the computer asked to be answered on the phone (PH12), and how many times one was asked: the phone
   * scrolls to it when this changes. It travels only inside the encrypted reply, never in an address.
   */
  asked: { key: string; n: number; /** How the question stood when asked: answered on the computer since, it is done with. */ was: string } | null;
  /** Questions asked of the tutor with a photo (PT1): how many (the computer follows the turn when this changes), and whether one is being answered. */
  tutorAsks: number;
  tutoring: boolean;
  /**
   * The turns asked of the tutor beside practice or a worksheet (PT1b): that conversation is the page's, not kept, so
   * the computer's page adds these to it.
   */
  tutorTurns: { question: string; reply: string }[];
  /** The notes this link made from photos (PT2): only these get more pages; and how many photos it has kept so (the computer reads its notes again when this changes). */
  notes: Set<number>;
  noted: number;
  /** The note the last photo went to, for the computer to open. */
  lastNote: number | null;
  /** How many pages of an assignment the phone has sent (HW1c): each waits among the photos until the computer takes it. */
  pages: number;
}

/** How long a link lives, and how much one answer (what a written answer may hold on the computer) and one request may hold. */
const LINK_MS = 3 * 60 * 60 * 1000;
export const ANSWER_CHARS = 6000;
const REQUEST_BYTES = 64 * 1024;
/** A photo as the phone sends it (made smaller there first), the request that carries one, and how many a link holds. */
export { PHOTO_BYTES } from "./limits.ts";
import { PHOTO_BYTES } from "./limits.ts";
const PHOTO_REQUEST_BYTES = 1_900_000;
const MAX_PHOTOS = 12;
/**
 * A request that doesn't open with the key is simply refused: with a 256-bit key there is nothing to
 * guess, so a link is never ended for bad requests (anyone on the network could send those, and end
 * it for the learner). Past this many refused in ten seconds, further bad ones are told to wait;
 * the phone's own requests, which do open, are never held back by someone else's flood.
 */
const RATE = { refused: 40, ms: 10_000 };
/** Answers a link may have graded: per question, in all, and the least time between two (PH4). */
const SUBMITS = { perQuestion: 5, perLink: 40, gapMs: 3000 };
/** Questions a link may put to the tutor with a photo (PT1): each is a reply. */
const TUTOR_ASKS = 30;
/** Photos a link may keep in the notebook (PT2), and a photo's largest size there: what a note keeps of a pasted picture. */
const NOTE_PHOTOS = 40;
/** Pages of an assignment a link may send (HW1c): twice what one keeps, for pages taken again. */
const PAGES = 40;
export const NOTE_PHOTO_BYTES = 375_000;
/** What a question to the tutor from the phone may hold, as one typed on the computer may. */
const TUTOR_QUESTION_CHARS = 4000;
/** Photos a link may have read on the phone (PH5): each is a model call. Twice the photos a link holds, for a reading again. */
const READS = 24;
/** How often links are checked for having run out, or their lesson having ended. */
const SWEEP_MS = 10_000;

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

/** This computer's address on the local network: a private IPv4 address of an interface that is up. Null when there is none. */
export function lanAddress(): string | null {
  const found: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal || !privateAddress(a.address)) continue;
      // Not the networks of virtual machines, containers or a VPN: the phone isn't on those.
      if (/^(utun|tun|tap|bridge|vmnet|vboxnet|docker|veth|br-|llw|awdl|anpi)/i.test(name)) continue;
      found.push({ name, address: a.address });
    }
  }
  // Wi-Fi and Ethernet first (en0, en1, … on a Mac; eth, wlan elsewhere).
  const rank = (n: string) => (/^(en|eth|wlan|wl)\d*/i.test(n) ? 0 : 1);
  found.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  return found[0]?.address ?? null;
}

/** A private IPv4 address, or this computer itself: the only kinds of address the phone server listens on. */
export function privateAddress(address: string): boolean {
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d{1,3}(\.\d{1,3}){0,2}$/.test(address);
}

/** A QR code as rows of dark and light squares, for the page to draw. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** The most stills the phone may say it keeps: three figures a question, for a few hundred questions. */
const PHONE_HAS_MAX = 1000;

/** A question's figures as the phone gets them (GM2): none sent when it has none. */
function withFigures(prompt: string, has: ReadonlySet<string>): { figures?: (PhoneFigure | KeptFigure)[] } {
  const figures = figuresFor(prompt, has);
  return figures.length ? { figures } : {};
}

/** Whether an answer from the phone is one the question takes: for a choice, an option's number; for an order, each event's number once. */
export function validAnswer(q: PhoneQuestion, text: string): boolean {
  const n = q.options?.length ?? 0;
  if (q.answer === "choice") return /^\d+$/.test(text) && Number(text) < n;
  if (q.answer === "order") {
    const parts = text.split(",");
    return parts.length === n && parts.every((p) => /^\d+$/.test(p)) && new Set(parts.map(Number)).size === n && parts.every((p) => Number(p) < n);
  }
  return true;
}

/** How a question stands (graded, or an exam's answer recorded): a change since it was asked means it was answered. */
const standing = (q: PhoneQuestion | undefined): string => JSON.stringify([q?.result ?? null, q?.answered ?? false]);

/**
 * The question asked of the phone (PH12), for it to scroll to when `n` changes; null when none is, or it was answered
 * (on the phone, or on the computer since it was asked: then it is done with here too).
 */
function askedOf(link: Link, questions: PhoneQuestion[] | undefined): { key: string; n: number } | null {
  const a = link.asked;
  if (!a?.key) return null;
  if (standing(questions?.find((q) => q.key === a.key)) !== a.was) {
    link.asked = { key: "", n: a.n, was: "" };
    return null;
  }
  return { key: a.key, n: a.n };
}

/** A lesson's link, not a practice page's, a worksheet's or a check's: those are named `<kind>:<id>`. */
const isLesson = (sessionId: string) => !sessionId.includes(":");
/** A link with a tutor to ask about a photo (PT1, PT1b): a lesson's, a practice page's or a worksheet's; not a check's. */
const hasTutor = (sessionId: string) => !/^(assessment|assignment|pages):/.test(sessionId);
/** A link for photographing an assignment's pages, before it is added (HW1c): it has no questions. */
const isPages = (sessionId: string) => sessionId.startsWith("pages:");
/** A link for an assignment's questions (HW1c): what is sent goes beside their working on the computer; nothing is graded. */
const isHomework = (sessionId: string) => sessionId.startsWith("assignment:");

const photosOf = (link: Link): PhonePhoto[] => [...link.photos].map(([key, p]) => ({ key, at: p.at, bytes: p.data.length }));

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png" };
const HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export interface PhoneOptions {
  /** Grade an answer submitted on the phone (PH4). Without one, every answer is a draft. */
  submit?: PhoneSubmit;
  /** Read a photo into text on the phone's asking (PH5). Without one, a photo is read on the computer only. */
  read?: PhoneRead;
  /** What reading a photo costs, for the phone to show by its button. */
  readCost?: () => Promise<unknown>;
  /** What grading a photo as it is costs (PH9), for the phone to show by its button. */
  photoCost?: () => Promise<unknown>;
  /** The limits on gradings from the phone (tests set them). */
  limits?: Partial<typeof SUBMITS>;
  /** What a model's grading of one answer costs, for the phone to show by Submit. */
  gradeCost?: () => Promise<unknown>;
  /** The built web app: the phone page and its script files are served from it. */
  webDir?: string | undefined;
  /** The questions of a lesson, with its title; null when there is no such lesson to answer. */
  questions: (sessionId: string) => { title: string; questions: PhoneQuestion[] } | null;
  /** Whether the grader's or the tutor's models can be given a picture (PH9): without one, a photo is neither graded nor read. */
  sees?: (role: "grader" | "tutor") => Promise<boolean>;
  /** Ask a lesson's tutor about a photo of the learner's work (PT1). Without one, the phone doesn't offer it. */
  tutor?: PhoneTutor;
  /** What a tutor's reply to a photo costs, for the phone to show by Send. */
  tutorCost?: (sessionId: string) => Promise<unknown>;
  /** Keep a photo of the learner's notes in the goal's notebook (PT2). Without one, the phone doesn't offer it. */
  note?: PhoneNote;
  /** Where to listen (tests use this computer itself). */
  address?: () => string | null;
}

export class PhoneLinks {
  private links = new Map<string, Link>();
  private server: Server | null = null;
  private listening: { host: string; port: number } | null = null;
  /** A listener being started: two links opened at once share it. */
  private starting: Promise<{ host: string; port: number }> | null = null;
  /** Counts the times listening was stopped: a listener that finishes starting after a stop is closed again. */
  private stops = 0;
  private sweep: ReturnType<typeof setInterval> | null = null;
  private readonly opts: PhoneOptions;
  constructor(opts: PhoneOptions) {
    this.opts = opts;
  }

  /**
   * Open a link for a lesson (ending any earlier one for it) and start listening if not already. `ask`: a question to
   * open the phone at (PH12); it is kept on the link, and the address is the same with or without it.
   */
  async open(sessionId: string, ask?: string | null): Promise<{ url: string; qr: boolean[][]; expiresAt: string }> {
    const lesson = this.opts.questions(sessionId);
    if (!lesson) throw new Error("There are no questions here to answer from a phone.");
    if (!this.opts.webDir) throw new Error("The phone page isn't available in this build.");
    const at = await this.listen();
    // Looked up once listening: two opens for one lesson at the same moment leave one link, not two.
    const earlier = this.forSession(sessionId);
    const link: Link = { id: b64(randomBytes(16)), key: new Uint8Array(randomBytes(nacl.secretbox.keyLength)), sessionId, title: lesson.title, expiresAt: Date.now() + LINK_MS, device: null, seq: 0, recent: [], drafts: new Map(), photos: new Map(), graded: 0, grading: new Set(), submits: new Map(), lastSubmit: 0, read: new Map(), reads: 0, reading: false, lastSeen: null, asked: null, tutorAsks: 0, tutoring: false, tutorTurns: [], notes: new Set(), noted: 0, lastNote: null, pages: 0 };
    const first = ask ? lesson.questions.find((q) => q.key === ask && q.typed) : undefined;
    if (first) link.asked = { key: first.key, n: 1, was: standing(first) };
    this.links.set(link.id, link);
    // The earlier link for this lesson stops working; the listener stays, since the new one needs it.
    if (earlier) this.links.delete(earlier.id);
    const url = `http://${at.host}:${at.port}/p/${link.id}#${b64(link.key)}`;
    return { url, qr: qrModules(url), expiresAt: new Date(link.expiresAt).toISOString() };
  }

  /** The link open for a lesson: whether a phone has connected, the drafts it sent, and the question asked of it (PH12). */
  status(sessionId: string): { open: true; connected: boolean; expiresAt: string; drafts: PhoneDraft[]; photos: PhonePhoto[]; graded: number; asked: string | null; tutorAsks: number; tutorTurns: { question: string; reply: string }[]; noted: number; lastNote: number | null } | { open: false } {
    const link = this.forSession(sessionId);
    if (!link) return { open: false };
    return { open: true, connected: link.device !== null, expiresAt: new Date(link.expiresAt).toISOString(), drafts: [...link.drafts.values()], photos: photosOf(link), graded: link.graded, asked: askedOf(link, this.opts.questions(sessionId)?.questions)?.key ?? null, tutorAsks: link.tutorAsks, tutorTurns: link.tutorTurns, noted: link.noted, lastNote: link.lastNote };
  }

  /**
   * Ask for one question to be answered on the phone (PH12): the phone scrolls to it the next time it looks. Asking
   * another moves the prompt; asking the same again scrolls to it again. "no_link" without a link open here,
   * "unknown_question" for a question the link doesn't have, or one answered on the computer only.
   */
  ask(sessionId: string, key: string): { ok: true } | { error: "no_link" | "unknown_question" } {
    const link = this.forSession(sessionId);
    if (!link) return { error: "no_link" };
    const question = this.opts.questions(sessionId)?.questions.find((q) => q.key === key && q.typed);
    if (!question) return { error: "unknown_question" };
    link.asked = { key, n: (link.asked?.n ?? 0) + 1, was: standing(question) };
    return { ok: true };
  }

  /** The asked question was answered (a draft sent, or graded): the prompt is done with. */
  private answered(link: Link, key: string): void {
    if (link.asked?.key === key) link.asked = { key: "", n: link.asked.n, was: "" };
  }

  /** The photo sent for a question, for the computer to show and have read. Null when there is none. */
  photo(sessionId: string, key: string): Buffer | null {
    return this.forSession(sessionId)?.photos.get(key)?.data ?? null;
  }

  /** When a question's photo arrived: which photo it is, if one was taken again since. */
  photoAt(sessionId: string, key: string): string | null {
    return this.forSession(sessionId)?.photos.get(key)?.at ?? null;
  }

  /** Forget a question's photo: it was read and confirmed, or the learner doesn't want it. With `at`, only if it is still that photo (one taken again since is kept). */
  discardPhoto(sessionId: string, key: string, at?: string | null): void {
    const photos = this.forSession(sessionId)?.photos;
    if (photos && (!at || photos.get(key)?.at === at)) photos.delete(key);
  }

  /** Forget a draft that was used on the computer (HW1c): only that one, not another sent since. */
  discardDraft(sessionId: string, key: string, at: string): void {
    const drafts = this.forSession(sessionId)?.drafts;
    if (drafts?.get(key)?.at === at) drafts.delete(key);
  }

  /**
   * Grade a question's answer (PH4), or its photo (PH9), within the limits on gradings: a few tries a question, a bounded
   * number a link, not back to back. A photo graded is forgotten, unless another was taken meanwhile.
   */
  private async grade(link: Link, question: PhoneQuestion, text: string, photo?: { data: Buffer; at: string }): Promise<{ ok: true; result: Awaited<ReturnType<PhoneSubmit>> } | { error: string; message?: string }> {
    if (!this.opts.submit) return { error: "unknown_question" };
    if (link.grading.has(question.key)) return { error: "busy" };
    const tries = link.submits.get(question.key) ?? 0;
    const total = [...link.submits.values()].reduce((n, x) => n + x, 0);
    const limits = { ...SUBMITS, ...this.opts.limits };
    if (tries >= limits.perQuestion || total >= limits.perLink) return { error: "limit" };
    if (Date.now() - link.lastSubmit < limits.gapMs) return { error: "too_soon" };
    link.submits.set(question.key, tries + 1);
    link.lastSubmit = Date.now();
    link.grading.add(question.key);
    try {
      const result = await this.opts.submit(link.sessionId, question, text, photo?.data);
      link.graded++;
      this.answered(link, question.key);
      link.drafts.delete(question.key);
      if (photo) {
        // Only this photo is done with: one taken again meanwhile, and its reading, are kept.
        if (link.photos.get(question.key)?.at === photo.at) {
          link.photos.delete(question.key);
          link.read.delete(question.key);
        }
      } else this.usedReading(link, question.key);
      return { ok: true, result };
    } catch (err) {
      return { error: "grading", message: ((err as Error).message || "It couldn't be graded.").slice(0, 300) };
    } finally {
      link.grading.delete(question.key);
    }
  }

  /** Grade a question's photo, from the phone or the computer (PH9): an error code when it can't be. */
  private async gradePhoto(link: Link, key: string): Promise<{ ok: true; result: Awaited<ReturnType<PhoneSubmit>> } | { error: string; message?: string }> {
    const question = this.opts.questions(link.sessionId)?.questions.find((q) => q.key === key);
    if (!question || !question.typed || !question.gradable || !question.photo || (question.answer ?? "text") !== "text") return { error: "not_photo" };
    const photo = link.photos.get(key);
    if (!photo) return { error: "no_photo" };
    if (!(await this.opts.sees?.("grader").catch(() => false))) return { error: "no_vision" };
    return this.grade(link, question, "", photo);
  }

  /** Grade a question's photo from the computer (PH9), within the same limits as the phone's. */
  async submitPhoto(sessionId: string, key: string): Promise<{ ok: true; result: Awaited<ReturnType<PhoneSubmit>> } | { error: string; message?: string }> {
    const link = this.forSession(sessionId);
    return link ? this.gradePhoto(link, key) : { error: "no_link" };
  }

  /** The answer to a question was sent from the phone: the photo read there for it is done with, unless one was taken again since (PH5). */
  private usedReading(link: Link, key: string): void {
    const at = link.read.get(key);
    if (at && link.photos.get(key)?.at === at) link.photos.delete(key);
    link.read.delete(key);
  }

  close(sessionId: string): void {
    const link = this.forSession(sessionId);
    if (link) this.end(link);
  }

  /** Stop listening and forget every link. */
  shutdown(): void {
    this.links.clear();
    this.stop();
  }

  private forSession(sessionId: string): Link | null {
    for (const l of [...this.links.values()]) {
      if (l.sessionId !== sessionId) continue;
      if (this.over(l)) this.end(l);
      else return l;
    }
    return null;
  }

  /** A link that has run out, or whose lesson has ended: it stops working, whether or not the phone asks again. */
  private over(link: Link): boolean {
    return link.expiresAt <= Date.now() || this.opts.questions(link.sessionId) === null;
  }

  private end(link: Link): void {
    this.links.delete(link.id);
    // With no link left, nothing listens on the network.
    if (this.links.size === 0) this.stop();
  }

  private stop(): void {
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    this.server?.close();
    this.server?.closeAllConnections?.();
    this.server = null;
    this.listening = null;
    this.starting = null;
    this.stops++;
  }

  private listen(): Promise<{ host: string; port: number }> {
    const host = (this.opts.address ?? lanAddress)();
    if (this.listening && this.listening.host === host) return Promise.resolve(this.listening);
    if (this.listening) {
      // The computer moved to another network: the old address is gone, and the links made for it with it.
      this.links.clear();
      this.stop();
    }
    this.starting ??= this.start(host).finally(() => (this.starting = null));
    return this.starting;
  }

  private async start(host: string | null): Promise<{ host: string; port: number }> {
    if (!host) throw new Error("This computer isn't on a local network. Connect it to the same Wi-Fi as your phone.");
    if (!privateAddress(host)) throw new Error("The phone page is only served on a local network.");
    const begun = this.stops;
    // Idle and half-open connections are looked for every few seconds, so the timeouts below hold.
    const server = createServer({ connectionsCheckingInterval: 5_000 }, (req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500, HEADERS);
        res.end();
      });
    });
    // A phone's requests are small: nothing may take long to arrive, and not many at once. (A grading may then take
    // a while to answer: these limits are on receiving a request, not on the reply.)
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    server.keepAliveTimeout = 5_000;
    server.maxConnections = 32;
    await new Promise<void>((done, fail) => {
      server.once("error", fail);
      // Only on the local network's own address, and a port the system picks.
      server.listen(0, host, () => done());
    });
    const address = server.address();
    // Stopped while it was starting (the app is closing): this listener isn't kept.
    if (this.stops !== begun || !address || typeof address === "string") {
      server.close();
      throw new Error("Couldn't start listening for your phone.");
    }
    this.server = server;
    this.listening = { host, port: address.port };
    this.sweep = setInterval(() => {
      for (const l of [...this.links.values()]) if (this.over(l)) this.end(l);
    }, SWEEP_MS);
    this.sweep.unref();
    return this.listening;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://phone").pathname;
    const page = /^\/p\/([A-Za-z0-9_-]{16,32})$/.exec(path);
    const box = /^\/p\/([A-Za-z0-9_-]{16,32})\/x$/.exec(path);
    const webDir = this.opts.webDir!;
    if (req.method === "GET" && page) {
      // The page is the same for every link and holds nothing of the lesson: what it shows comes encrypted.
      const html = await readFile(join(resolve(webDir), "phone.html")).catch(() => null);
      if (!html) return void res.writeHead(404, HEADERS).end("Not found");
      return void res.writeHead(200, { ...HEADERS, "content-type": MIME[".html"]! }).end(html);
    }
    if (req.method === "GET" && path.startsWith("/assets/")) {
      // Only what is inside the build's assets folder, however the path is written.
      const file = resolveStaticPath(join(resolve(webDir), "assets"), path.slice("/assets".length));
      const body = file ? await readFile(file).catch(() => null) : null;
      if (!body) return void res.writeHead(404, HEADERS).end("Not found");
      return void res.writeHead(200, { ...HEADERS, "cache-control": "public, max-age=3600", "content-type": MIME[extname(path)] ?? "application/octet-stream" }).end(body);
    }
    if (req.method === "POST" && box) {
      const link = this.links.get(box[1]!);
      if (!link || link.expiresAt <= Date.now()) return void res.writeHead(410, HEADERS).end("This link has ended.");
      // Said to be too large: refused before any of it is read.
      if (Number(req.headers["content-length"] ?? 0) > PHOTO_REQUEST_BYTES) return void res.writeHead(413, { ...HEADERS, connection: "close" }).end("Too large.");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        // Room for a photo; what a request may hold for anything else is checked once it is opened.
        if (size > PHOTO_REQUEST_BYTES) {
          res.writeHead(413, { ...HEADERS, connection: "close" }).end("Too large.", () => req.destroy());
          return;
        }
        chunks.push(chunk as Buffer);
      }
      const reply = await this.answer(link, Buffer.concat(chunks).toString("utf8"));
      // Not made with this link's key, or sent before: refused, and nothing else follows from it.
      if (!reply) {
        const now = Date.now();
        link.recent = link.recent.filter((t) => now - t < RATE.ms);
        if (link.recent.length >= RATE.refused) return void res.writeHead(429, { ...HEADERS, "retry-after": "10", connection: "close" }).end("Too many requests.");
        link.recent.push(now);
        return void res.writeHead(400, HEADERS).end("Bad request.");
      }
      return void res.writeHead(200, { ...HEADERS, "content-type": "application/json" }).end(reply.body, () => reply.over && this.end(link));
    }
    res.writeHead(404, HEADERS).end("Not found");
  }

  /** Decrypt one request, act on it, and encrypt the reply (`over`: the link ends with it). Null when the request wasn't made with the link's key. */
  private async answer(link: Link, body: string): Promise<{ body: string; over?: boolean } | null> {
    let request: { dir?: unknown; device?: unknown; seq?: unknown; op?: unknown; key?: unknown; text?: unknown; data?: unknown; photo?: unknown; has?: unknown; graded?: unknown; title?: unknown; noteId?: unknown };
    try {
      const { n, c } = JSON.parse(body) as { n: string; c: string };
      const nonce = unb64(n);
      if (nonce.length !== nacl.secretbox.nonceLength) return null;
      const plain = nacl.secretbox.open(unb64(c), nonce, link.key);
      if (!plain) return null;
      const parsed: unknown = JSON.parse(Buffer.from(plain).toString("utf8"));
      // A request says it is one ("c": from the phone): a reply of this server's, sent back to it, isn't.
      if (!parsed || typeof parsed !== "object" || (parsed as { dir?: unknown }).dir !== "c") return null;
      request = parsed;
      // Only a photo may be large.
      if (request.op !== "photo" && request.op !== "tutor" && request.op !== "note" && request.op !== "page" && body.length > REQUEST_BYTES) return null;
    } catch {
      return null;
    }
    const asked = typeof request.seq === "number" && Number.isSafeInteger(request.seq) ? request.seq : -1;
    // A reply says it is one ("s"), and which request it answers: the phone takes no other.
    const seal = (value: Record<string, unknown>, over = false) => {
      const nonce = new Uint8Array(randomBytes(nacl.secretbox.nonceLength));
      return { body: JSON.stringify({ n: b64(nonce), c: b64(nacl.secretbox(new Uint8Array(Buffer.from(JSON.stringify({ ...value, dir: "s", re: asked }), "utf8")), nonce, link.key)) }), over };
    };
    const device = typeof request.device === "string" && request.device.length >= 16 && request.device.length <= 64 ? request.device : null;
    const seq = asked;
    if (!device) return null;
    if (link.device !== null) {
      const a = Buffer.from(link.device);
      const b = Buffer.from(device);
      // The link answers the first phone only: a second one that got hold of the code is told so.
      if (a.length !== b.length || !timingSafeEqual(a, b)) return seal({ error: "other_device" });
    }
    // A request already seen is refused: recording one and sending it again does nothing.
    if (seq <= link.seq) return null;
    link.device = device;
    link.seq = seq;
    link.lastSeen = Date.now();
    const lesson = this.opts.questions(link.sessionId);
    // The lesson is over: the phone is told, and the link ends with this reply.
    if (!lesson) return seal({ error: "ended" }, true);
    if (request.op === "open") {
      // The stills the phone says it keeps (FE4): named only, not sent again. (As many as a lesson's questions have.)
      const has = new Set(Array.isArray(request.has) ? request.has.slice(0, PHONE_HAS_MAX).filter((id): id is string => typeof id === "string" && id.length <= 32) : []);
      const submit = !!this.opts.submit;
      const cost = submit && lesson.questions.some((q) => q.gradable && q.byModel) ? await this.opts.gradeCost?.().catch(() => null) : null;
      // Whether a photo can be read here, and what it costs (PH5).
      // Only by a model that can see the photo (PH9): otherwise the phone doesn't offer it.
      const readable = !!this.opts.read && lesson.questions.some((q) => q.typed && (q.answer ?? "text") === "text") && (await this.opts.sees?.("tutor").catch(() => false) ?? true);
      const readCost = readable ? await this.opts.readCost?.().catch(() => null) : null;
      // Submitting the photo itself, graded from it (PH9): for the questions that can be, when the grader can see it.
      const photoGraded = submit && lesson.questions.some((q) => q.photo && q.gradable) && !!(await this.opts.sees?.("grader").catch(() => false));
      const photoCost = photoGraded ? await this.opts.photoCost?.().catch(() => null) : null;
      // A photo of their work to ask the lesson's tutor about (PT1): a lesson's link only, where the tutor's model can see it.
      // (Or beside a practice page or a worksheet, PT1b: their tutor.)
      const tutor = !!this.opts.tutor && hasTutor(link.sessionId) && !!(await this.opts.sees?.("tutor").catch(() => false));
      const tutorCost = tutor ? await this.opts.tutorCost?.(link.sessionId).catch(() => null) : null;
      // A photo of their notes to keep in the notebook (PT2): a lesson's link only.
      const notes = !!this.opts.note && isLesson(link.sessionId);
      return seal({ tutor, tutorCost: tutorCost ?? null, tutorGraded: tutor && isLesson(link.sessionId), notes, title: lesson.title, questions: lesson.questions.map(({ photo, ...q }) => ({ ...q, ...withFigures(q.prompt, has), gradable: submit && !!q.gradable, ...(photoGraded && photo && q.gradable ? { photo: true } : {}) })), drafts: [...link.drafts.values()], photos: photosOf(link), cost: cost ?? null, read: readable, readCost: readCost ?? null, photoCost: photoCost ?? null, asked: askedOf(link, lesson.questions), ...(isPages(link.sessionId) ? { pages: link.pages } : {}), ...(isHomework(link.sessionId) && !lesson.questions.some((q) => q.exam) ? { homework: true } : {}) });
    }
    // Submit (PH4): graded at once, as on the computer; the phone is told how it went.
    if (request.op === "submit") {
      // Graded from the question's photo (PH9), not from text.
      if (request.photo === true) {
        const r = await this.gradePhoto(link, typeof request.key === "string" ? request.key : "");
        return seal("error" in r ? r : { ...r, photos: photosOf(link) });
      }
      const question = lesson.questions.find((q) => q.key === request.key);
      if (!question || !question.typed || !question.gradable || !this.opts.submit || typeof request.text !== "string") return seal({ error: "unknown_question" });
      const text = request.text.slice(0, ANSWER_CHARS);
      if (!text.trim() || !validAnswer(question, text)) return seal({ error: "bad_answer" });
      // Each grading can cost a model call: a few tries a question, a bounded number a link, not back to back.
      const r = await this.grade(link, question, text);
      return seal("error" in r ? r : { ...r, photos: photosOf(link) });
    }
    if (request.op === "photo") {
      const question = lesson.questions.find((q) => q.key === request.key);
      // A photo is of written work: not an answer to a choice or an ordering.
      if (!question || !question.typed || (question.answer ?? "text") !== "text") return seal({ error: "unknown_question" });
      // No data: the photo is taken back.
      if (request.data === null || request.data === "") {
        link.photos.delete(question.key);
        return seal({ ok: true, photos: photosOf(link) });
      }
      const data = typeof request.data === "string" ? Buffer.from(request.data, "base64") : null;
      // A JPEG, as the phone page makes it (which also leaves out where it was taken), and no larger than it makes them.
      if (!data || data.length < 100 || data.length > PHOTO_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return seal({ error: "bad_photo" });
      // A photo for a question the split's correction took away (HW1c) can't be reached any more: it doesn't count.
      if (isHomework(link.sessionId)) for (const k of [...link.photos.keys()]) if (!lesson.questions.some((q) => q.key === k)) link.photos.delete(k);
      if (!link.photos.has(question.key) && link.photos.size >= MAX_PHOTOS) return seal({ error: "too_many_photos" });
      link.photos.set(question.key, { data, at: new Date().toISOString() });
      // Homework isn't graded: its photo is what was asked for.
      if (isHomework(link.sessionId)) this.answered(link, question.key);
      return seal({ ok: true, photos: photosOf(link) });
    }
    // Read a photo on the phone (PH5): what was read goes back to the phone, into the question's own answer box, to be
    // checked and corrected there before it is submitted. Nothing is graded by reading.
    if (request.op === "read") {
      const question = lesson.questions.find((q) => q.key === request.key);
      if (!question || !question.typed || (question.answer ?? "text") !== "text" || !this.opts.read) return seal({ error: "unknown_question" });
      if (!link.photos.has(question.key)) return seal({ error: "no_photo" });
      // One at a time, and a bounded number a link: each is a model call.
      if (link.reading) return seal({ error: "busy" });
      if (link.reads >= READS) return seal({ error: "read_limit" });
      link.reads++;
      link.reading = true;
      const asked = link.photos.get(question.key)!.at;
      try {
        const r = await this.opts.read(link.sessionId, question.key);
        // The photo this is the reading of: when the answer made from it is sent, it is forgotten. Only if it is the one
        // asked about: a photo taken again meanwhile is kept.
        if (r.at === asked) link.read.set(question.key, asked);
        return seal({ ok: true, text: r.text.slice(0, ANSWER_CHARS) });
      } catch (err) {
        return seal({ error: "reading", message: ((err as Error).message || "It couldn't be read.").slice(0, 300) });
      } finally {
        link.reading = false;
      }
    }
    // A photo of their work, and a question about it, for the lesson's tutor (PT1): asked as on the computer, the turn
    // shown there too; the reply comes back here once it is written. The photo isn't kept.
    if (request.op === "tutor") {
      if (!this.opts.tutor || !hasTutor(link.sessionId)) return seal({ error: "unknown" });
      const data = typeof request.data === "string" ? Buffer.from(request.data, "base64") : null;
      if (!data || data.length < 100 || data.length > PHOTO_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return seal({ error: "bad_photo" });
      const question = (typeof request.text === "string" ? request.text : "").trim().slice(0, TUTOR_QUESTION_CHARS) || "Look at my work: is it right, and if not, where did I go wrong?";
      if (link.tutoring) return seal({ error: "busy" });
      // (Each ask is counted twice: as it is asked and as it ends.)
      if (link.tutorAsks >= TUTOR_ASKS * 2) return seal({ error: "tutor_limit" });
      link.tutorAsks++;
      link.tutoring = true;
      try {
        const r = await this.opts.tutor(link.sessionId, question, data, request.graded === true && isLesson(link.sessionId));
        if (!isLesson(link.sessionId)) link.tutorTurns.push({ question, reply: r.reply });
        return seal({ ok: true, reply: r.reply });
      } catch (err) {
        return seal({ error: "tutor", message: ((err as Error).message || "The tutor couldn't answer.").slice(0, 300) });
      } finally {
        link.tutoring = false;
        // Counted again once it has ended: a computer that looked before the turn had started looks once more.
        link.tutorAsks++;
      }
    }
    // The next page of an assignment being added (HW1c): it waits with the photos until the computer's form takes it.
    if (request.op === "page") {
      if (!isPages(link.sessionId)) return seal({ error: "unknown" });
      const data = typeof request.data === "string" ? Buffer.from(request.data, "base64") : null;
      if (!data || data.length < 100 || data.length > PHOTO_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return seal({ error: "bad_photo" });
      if (link.pages >= PAGES) return seal({ error: "page_limit" });
      if (link.photos.size >= MAX_PHOTOS) return seal({ error: "pages_waiting" });
      link.photos.set(`page:${link.pages}`, { data, at: new Date().toISOString() });
      link.pages++;
      return seal({ ok: true, pages: link.pages });
    }
    // A photo of their notes, kept in the goal's notebook (PT2): a new note, or one more page of one this link made.
    if (request.op === "note") {
      if (!this.opts.note || !isLesson(link.sessionId)) return seal({ error: "unknown" });
      const data = typeof request.data === "string" ? Buffer.from(request.data, "base64") : null;
      if (!data || data.length < 100 || data.length > NOTE_PHOTO_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return seal({ error: "bad_photo" });
      const more = typeof request.noteId === "number" ? request.noteId : null;
      if (more !== null && !link.notes.has(more)) return seal({ error: "unknown" });
      if (link.noted >= NOTE_PHOTOS) return seal({ error: "note_limit" });
      const title = (typeof request.title === "string" ? request.title : "").trim().slice(0, 200);
      try {
        const kept = this.opts.note(link.sessionId, data, title, more);
        link.notes.add(kept.noteId);
        link.noted++;
        link.lastNote = kept.noteId;
        return seal({ ok: true, ...kept });
      } catch (err) {
        return seal({ error: "note", message: ((err as Error).message || "It couldn't be kept.").slice(0, 300) });
      }
    }
    if (request.op === "answer") {
      const question = lesson.questions.find((q) => q.key === request.key);
      if (!question || !question.typed || typeof request.text !== "string") return seal({ error: "unknown_question" });
      const text = request.text.slice(0, ANSWER_CHARS);
      // A choice is one option's number; an order is every event's number, once each.
      if (text.trim() && !validAnswer(question, text)) return seal({ error: "bad_answer" });
      if (text.trim()) {
        link.drafts.set(question.key, { key: question.key, text, at: new Date().toISOString() });
        this.usedReading(link, question.key);
        this.answered(link, question.key);
      } else link.drafts.delete(question.key);
      return seal({ ok: true, drafts: [...link.drafts.values()], photos: photosOf(link) });
    }
    return seal({ error: "unknown" });
  }
}
