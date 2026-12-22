/**
 * The one script that runs in a saved page's frame (OV3, D135): plain JavaScript, put in the page by the gateway with
 * the response's nonce. It says what is selected, clicked and pointed at (`original-messages.ts`), marks passages, and
 * finds words, only where a reader can see them. It is written for the web views of older systems (macOS 11): no
 * lookbehind, and no CSS Custom Highlight API needed. The page is anyone's: nothing in it is trusted to be as it
 * should, and `document`'s methods are taken from its prototype, as an image named "createRange" would stand in for it.
 *
 * (No backtick, "${" or closing script tag may be in it.)
 */
export const FRAME_SCRIPT = String.raw`(function () {
"use strict";
if (window.parent === window) return;
const app = window.parent;
const say = (message) => app.postMessage(Object.assign({ om: 1 }, message), "*");
const own = (name) => Document.prototype[name].bind(document);
const makeElement = own("createElement");
const makeRange = own("createRange");
const elementsAt = own("elementsFromPoint");
const html = Object.getOwnPropertyDescriptor(Document.prototype, "documentElement").get.call(document);
const nonce = (Object.getOwnPropertyDescriptor(Document.prototype, "currentScript").get.call(document) || {}).nonce;
const pageBody = () => Array.from(html.children).find((el) => el.tagName === "BODY") || null;

const MAX_TEXT = 4000;
const MAX_HREF = 2000;
const MAX_MARKS = 1000;
const LINK = "data-om-href";

/* ---------- work in slices ---------- */

/*
 * The frame and the app share one thread, and a page can be made to be slow to read. So what reads it (a function* that
 * yields after each small step) works in slices, with pauses for the app between them, and gives up when it has worked
 * for too long.
 */
const SLICE = 120;
const PAUSE = 16;
const WORK_LIMIT = 3000;
let tasks = [];
let working = 0;
const now = () => performance.now();

/* Starts a job, in place of one of the same kind not yet done. done: told its result, or null when it gave up. */
function start(kind, steps, done) {
  tasks.filter((task) => task.kind === kind).forEach((task) => task.steps.return());
  tasks = tasks.filter((task) => task.kind !== kind).concat({ kind, steps, done, worked: 0 });
  if (!working) work();
}
function work() {
  working = 0;
  const task = tasks[0];
  if (!task) return;
  forgetBoxes();
  const began = now();
  let step = { done: false };
  let over = false;
  try {
    while (!step.done && !over && now() - began < SLICE) {
      step = task.steps.next();
      over = task.worked + now() - began > WORK_LIMIT;
    }
  } catch (e) {
    over = true;
  }
  task.worked += now() - began;
  if (step.done || over) {
    tasks = tasks.filter((other) => other !== task);
    if (!step.done) task.steps.return();
    task.done(step.done ? step.value : null);
  }
  if (tasks.length && !working) working = setTimeout(work, PAUSE);
}

/* ---------- the page's words, as they are compared ---------- */

/* Letters and digits only, in small letters, as quoteInText compares (library/reader.ts): a letter and its accents at a time. */
const CLUSTERS = /\P{M}\p{M}{0,20}|\p{M}{1,20}/gu;
const lettersIn = (cluster) => {
  if (cluster.length === 1 && cluster < "\u0080") return /[a-z0-9]/i.test(cluster) ? cluster.toLowerCase() : "";
  return cluster.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
};
const bare = (text) => (text.match(CLUSTERS) || []).map(lettersIn).join("");

/* ---------- what can be seen ---------- */

/* Text less than this high can't be read. */
const TINY = 4;
const styleOf = (el) => window.getComputedStyle(el);

/* A colour as [red, green, blue, opacity]; null when it is written in a way not read here. */
function colour(value) {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(value || "");
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}
function seeThrough(value) {
  const c = colour(value);
  return c ? c[3] < 0.1 : /\/\s*0*\.?0*%?\s*\)$/.test(value || "");
}
/* One colour laid over another, which has nothing showing through it. */
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
function brightness(c) {
  const [r, g, b] = c.slice(0, 3).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [dark, light] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

/* Cut away by its own clip or clip-path: the usual ways to hide text from the eye alone. */
function cutAway(style) {
  const clip = /^rect\((.*)\)$/.exec(style.clip || "");
  if (clip && style.position !== "static") {
    const [top, right, bottom, left] = clip[1].split(/[,\s]+/).map(parseFloat);
    if (right - left <= 1 || bottom - top <= 1) return true;
  }
  const shape = style.clipPath || style.webkitClipPath || "";
  return /^inset\(\s*(5\d|[6-9]\d|\d{3,})(\.\d+)?%/.test(shape) || /^(circle|ellipse)\(\s*0(px|%)?[\s)]/.test(shape);
}
/* An element that hides all that is in it. */
const hidesAll = (style) =>
  style.display === "none" || style.contentVisibility === "hidden" || /opacity\(0(\.0\d*)?%?\)/.test(style.filter || "") || cutAway(style);

/* The colour of an element's text. */
const textColour = (style) => style.webkitTextFillColor || style.color;
/* A text drawn by the background showing through its letters. */
const clippedToText = (style) => /text/.test(style.webkitBackgroundClip || style.backgroundClip || "");
const drawsText = (style) => style.visibility === "visible" && (!seeThrough(textColour(style)) || clippedToText(style));

/*
 * What is known of the elements around a text: asked of the page once, as boxes can be nested by the hundred around
 * thousands of texts. Forgotten when anything moves, and at each slice.
 */
let boxes = new Map();
let page = null;
function forgetBoxes() {
  boxes = new Map();
  page = null;
}
function boxOf(el) {
  let box = boxes.get(el);
  if (!box) {
    const style = styleOf(el);
    const cuts = style.display !== "inline" && style.display !== "contents";
    box = {
      position: style.position,
      moved: style.transform !== "none",
      across: cuts ? style.overflowX : "visible",
      down: cuts ? style.overflowY : "visible",
      hides: hidesAll(style),
      opacity: Number(style.opacity),
      sides: {},
    };
    boxes.set(el, box);
  }
  return box;
}
/* Along one side: where what a box shows starts and how long that is, and how far its contents reach when scrolled. */
function sideOf(el, across) {
  const { sides } = boxOf(el);
  const name = across ? "across" : "down";
  if (!sides[name]) {
    const edges = el.getBoundingClientRect();
    const begin = across ? edges.left + el.clientLeft : edges.top + el.clientTop;
    const size = across ? el.clientWidth : el.clientHeight;
    const [first, last] = reach(el, styleOf(el), across);
    const scrolled = across ? el.scrollLeft : el.scrollTop;
    sides[name] = { begin, size, first: begin - scrolled + first, last: begin - scrolled + last };
  }
  return sides[name];
}

/* The page itself. Scrolling the body is scrolling the page, unless html says something itself. */
function pageNow() {
  if (!page) {
    const body = pageBody();
    page = { body, bodyScrollsIt: styleOf(html).overflowY === "visible" };
    page.across = pageReach(true);
    page.down = pageReach(false);
  }
  return page;
}
const isThePage = (el) => el === html || (el === pageNow().body && pageNow().bodyScrollsIt);

/* How far a box's contents reach, from its own left or top edge, when scrolled all the way. */
function reach(el, style, across) {
  const view = across ? el.clientWidth : el.clientHeight;
  const all = across ? el.scrollWidth : el.scrollHeight;
  const backwards = across && style.direction === "rtl";
  return backwards ? [view - all, view] : [0, all];
}
/* The same for the page: as far as it scrolls, or as the window shows when it doesn't scroll that way. */
function pageReach(across) {
  const { body } = page;
  const [first, last] = reach(html, styleOf(html), across);
  const far = Math.max(last, body ? reach(body, styleOf(body), across)[1] : 0);
  const held = across && [html, body].some((el) => el && isThePage(el) && /hidden|clip/.test(styleOf(el).overflowX));
  if (held) return [Math.max(first, 0), Math.min(far, window.innerWidth)];
  /* Nobody looks for text several windows to the side. */
  const aside = 4 * window.innerWidth;
  return across ? [Math.max(first, -aside), Math.min(far, aside)] : [first, far];
}
/* The part of [from, to] that is inside [start, end]. */
const within = (from, to, start, end) => [Math.max(from, start), Math.min(to, end)];

/*
 * How much of a place on the page can be brought into view, along one side of it (0 to 1): what a box cuts off can't,
 * what a box scrolls to can.
 */
function reachable(rect, el, across) {
  let from = across ? rect.left : rect.top;
  let to = across ? rect.right : rect.bottom;
  let share = 1;
  const keep = (start, end) => {
    const [a, b] = within(from, to, start, end);
    share *= to > from ? Math.max(0, b - a) / (to - from) : 0;
    from = a;
    to = b;
  };
  /* A box placed by itself is cut off only by the boxes it is placed in. */
  let placed = "static";
  for (let around = el; around && !isThePage(around) && share > 0; around = around.parentElement) {
    const box = boxOf(around);
    const holds = box.position !== "static" || box.moved;
    const escapes = (placed === "absolute" && !holds) || (placed === "fixed" && !box.moved);
    if (escapes) continue;
    const overflow = across ? box.across : box.down;
    if (overflow !== "visible") {
      const side = sideOf(around, across);
      const shown = [side.begin, side.begin + side.size];
      if (overflow === "auto" || overflow === "scroll") {
        if (side.size < TINY) return 0;
        keep(side.first, side.last);
        [from, to] = shown;
      } else keep(shown[0], shown[1]);
    }
    placed = box.position;
  }
  if (placed === "fixed") keep(0, across ? window.innerWidth : window.innerHeight);
  else {
    const scrolled = across ? window.pageXOffset : window.pageYOffset;
    const [first, last] = across ? pageNow().across : pageNow().down;
    keep(first - scrolled, last - scrolled);
  }
  return share;
}
const onThePage = (rect, el) => rect.height >= TINY && rect.width > 0 && reachable(rect, el, true) > 0.85 && reachable(rect, el, false) > 0.5;

/* ---------- the page's text ---------- */

const NOT_TEXT = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "SELECT", "OPTION", "SVG", "TITLE"]);

/* A formula as its TeX, as the saved copy has it (texOf in library/reader.ts). */
const MAX_TEX = 4000;
const BLANK_TEX = /\\[hv]?phantom\s*\{[^{}]*\}|\\(?:text|page)?color(?:box)?\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g;
function texOf(math) {
  const note = Array.from(math.querySelectorAll("annotation")).find((a) => /tex/i.test(a.getAttribute("encoding") || ""));
  const tex = ((note ? note.textContent : math.getAttribute("alttext")) || "").slice(0, MAX_TEX);
  return tex.replace(/[^\S\n]+/g, " ").replace(BLANK_TEX, "").replace(/(^|[^\\])%.*$/gm, "$1").replace(/\s+/g, " ").trim();
}
const isFormula = (el) => el.tagName.toUpperCase() === "MATH";
/* Words written out in a formula: more than a formula's picture can vouch for. */
function readsAsWords(tex) {
  const runs = tex.replace(/\\[a-z]+/gi, "").match(/[a-z]+/gi) || [];
  return runs.some((run, i) => i > 0 && run.length >= 4 && runs[i - 1].length >= 4);
}
/* A formula's picture stands right beside it: few are looked at. */
const MAX_PICTURES = 20;
function pictureOf(tex, around) {
  const letters = bare(tex);
  const pictures = around.getElementsByTagName("img");
  for (let i = 0; i < MAX_PICTURES && pictures[i]; i++) {
    if (bare((pictures[i].getAttribute("alt") || "").slice(0, MAX_TEX)) === letters) return pictures[i];
  }
  return null;
}
/* What draws a formula for the eye: itself, or the picture or letters a page puts beside a hidden one. Null when nothing does. */
function drawingOf(math, tex) {
  const box = math.getBoundingClientRect();
  if (box.height >= TINY && styleOf(math).visibility === "visible" && isShown(math) && onThePage(box, math)) return math;
  if (readsAsWords(tex)) return null;
  let around = math.parentElement;
  for (let up = 0; around && up < 3; up++, around = around.parentElement) {
    const drawing = pictureOf(tex, around) || around.querySelector(".katex-html");
    if (drawing) return isShown(drawing) && onThePage(drawing.getBoundingClientRect(), drawing) ? drawing : null;
  }
  return null;
}
/* Whether nothing around an element hides it, as far as styles say. */
function isShown(el) {
  let opacity = 1;
  for (let around = el; around; around = around.parentElement) {
    const box = boxOf(around);
    opacity *= box.opacity;
    if (box.hides || opacity < 0.1) return false;
  }
  return true;
}

/*
 * The text a reader can see, in order. pieces: each run of it, with its node and the block it is in ("node" is the
 * formula for a formula). letters: all of it as it is compared; for each of them, which piece it is from (of), and where
 * in it (at, and len long). Made when first needed, and again when the page is laid out anew.
 */
let text = null;
let layouts = 0;
const forget = () => {
  text = null;
  layouts++;
  forgetBoxes();
};
/* Of a page that takes longer than this to read, what was read by then is all there is. */
const READ_LIMIT = 2000;

function* readText() {
  const pieces = [];
  const of = [];
  const at = [];
  const len = [];
  const found = [];
  const add = function* (piece) {
    piece.start = of.length;
    pieces.push(piece);
    const clusters = new RegExp(CLUSTERS.source, "gu");
    for (let match = clusters.exec(piece.text); match; match = clusters.exec(piece.text)) {
      const letters = lettersIn(match[0]);
      for (let i = 0; i < letters.length; i++) {
        of.push(pieces.length - 1);
        at.push(match.index);
        len.push(match[0].length);
      }
      found.push(letters);
      if (found.length % 500 === 0) yield;
    }
    piece.end = of.length;
  };
  const addFormula = function* (math, block) {
    const tex = texOf(math);
    const drawing = tex && drawingOf(math, tex);
    if (drawing) yield* add({ node: math, text: tex, block, drawing });
  };
  const range = makeRange();
  const isOnPage = (node, el) => {
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).some((rect) => onThePage(rect, el));
  };
  /* What is left to read, the next last: the children of an element, each with what is around them. */
  const left = [];
  const enter = function* (el, around, opacityAround) {
    const style = styleOf(el);
    const opacity = opacityAround * Number(style.opacity);
    if (isFormula(el) && texOf(el)) return yield* addFormula(el, around);
    if (hidesAll(style) || opacity < 0.1) {
      /* A formula can be hidden beside the picture that draws it. */
      for (const math of Array.from(el.querySelectorAll("math"))) {
        yield;
        yield* addFormula(math, around);
      }
      return;
    }
    const block = /^(inline|contents|ruby|math)/.test(style.display) ? around : el;
    const closed = el.tagName === "DETAILS" && !el.hasAttribute("open");
    left.push({ el, next: el.firstChild, block, opacity, closed, draws: !closed && drawsText(style) });
  };
  const readNext = function* (place) {
    const child = place.next;
    place.next = child.nextSibling;
    if (child.nodeType === 3) {
      /* Space between words is kept, for what a selection says. */
      if (place.draws && (!/\S/.test(child.data) || isOnPage(child, place.el))) yield* add({ node: child, text: child.data, block: place.block, drawing: null });
    } else if (child.nodeType === 1) {
      if (child.tagName === "BR") place.block = { after: child };
      else if (!NOT_TEXT.has(child.tagName.toUpperCase()) && (!place.closed || child.tagName === "SUMMARY")) yield* enter(child, place.block, place.opacity);
    }
  };
  const { body } = pageNow();
  if (body) yield* enter(body, body, Number(styleOf(html).opacity));
  while (left.length && tasks[0].worked < READ_LIMIT) {
    const place = left[left.length - 1];
    if (place.next) yield* readNext(place);
    else left.pop();
    yield;
  }
  return { pieces, of, at, len, letters: found.join("") };
}
function* pageText() {
  if (text) return text;
  const layout = layouts;
  const read = yield* readText();
  if (layout === layouts) text = read;
  return read;
}

/* ---------- places ---------- */

/* The letters from..to of the page's text, as one range for each piece they are in. */
function partsOf({ pieces, of, at, len }, from, to) {
  const parts = [];
  for (let i = from; i < to; ) {
    const piece = pieces[of[i]];
    let last = i;
    while (last + 1 < to && of[last + 1] === of[i]) last++;
    const range = makeRange();
    if (piece.drawing) range.selectNode(piece.drawing);
    else {
      /* From one piece to the next, what is between their letters is in it too. */
      range.setStart(piece.node, i === from ? at[i] : 0);
      range.setEnd(piece.node, last === to - 1 ? at[last] + len[last] : piece.node.length);
    }
    parts.push({ range, el: piece.drawing || piece.node.parentElement, drawn: !!piece.drawing });
    i = last + 1;
  }
  return parts;
}
const rectsOf = (part) => (part.drawn ? [part.el.getBoundingClientRect()] : Array.from(part.range.getClientRects()).filter((r) => r.width > 0));
function* isReachable(parts) {
  for (const part of parts) {
    yield;
    if (!rectsOf(part).every((rect) => onThePage(rect, part.el))) return false;
  }
  return true;
}

/* Where words are among letters, from a place on; -1 when nowhere. A stretch at a time. */
const STRETCH = 50000;
function* indexIn(letters, words, after) {
  for (let from = after; from < letters.length; from += STRETCH) {
    const at = letters.slice(from, from + STRETCH + words.length - 1).indexOf(words);
    if (at >= 0) return from + at;
    yield;
  }
  return -1;
}

/* The first place after the given letter where these words are, and pass the test. */
const MAX_PLACES = 20;
function* placeOf(words, after, test) {
  if (words.length < 3) return null;
  const read = yield* pageText();
  let from = yield* indexIn(read.letters, words, after);
  for (let tries = 0; from >= 0 && tries < MAX_PLACES; tries++) {
    const parts = partsOf(read, from, from + words.length);
    if (yield* test(parts)) return { parts, end: from + words.length };
    from = yield* indexIn(read.letters, words, from + 1);
  }
  return null;
}
/*
 * Where a quote is: its words in a row or, for one of several lines (each from a block of the saved copy, which leaves
 * out what is between them), each line after the one before it. Null when any of it isn't there.
 */
function* placesOf(quote, test) {
  const whole = yield* placeOf(bare(quote), 0, test);
  if (whole) return whole.parts;
  const lines = quote.split("\n").map(bare).filter(Boolean);
  if (lines.length < 2) return null;
  const parts = [];
  let after = 0;
  for (const line of lines) {
    const place = yield* placeOf(line, after, test);
    if (!place) return null;
    parts.push(...place.parts);
    after = place.end;
  }
  return parts;
}

/* Scrolls what has to be scrolled for a place to be in the middle of the view. */
function* bringIntoView(part, which) {
  const place = () => rectsOf(part)[which] || part.range.getBoundingClientRect();
  for (let box = part.el; box && !isThePage(box); box = box.parentElement) {
    const known = boxOf(box);
    const scrollsDown = /auto|scroll/.test(known.down) && box.scrollHeight > box.clientHeight;
    const scrollsAcross = /auto|scroll/.test(known.across) && box.scrollWidth > box.clientWidth;
    if (!scrollsDown && !scrollsAcross) continue;
    yield;
    const edges = box.getBoundingClientRect();
    const rect = place();
    if (scrollsDown) box.scrollTop += (rect.top + rect.bottom) / 2 - (edges.top + edges.bottom) / 2;
    if (scrollsAcross && (rect.left < edges.left || rect.right > edges.right)) box.scrollLeft += rect.left - edges.left - 16;
  }
  const rect = place();
  const aside = rect.left < 0 || rect.right > window.innerWidth ? rect.left - 16 : 0;
  window.scrollBy(aside, (rect.top + rect.bottom) / 2 - window.innerHeight / 2);
  forgetBoxes();
}

/* ---------- seen, or only there ---------- */

/* What the page is drawn on where nothing has a colour. */
function paper() {
  const dark = /dark/.test(styleOf(html).colorScheme || "") && window.matchMedia("(prefers-color-scheme: dark)").matches;
  return dark ? [18, 18, 18, 1] : [255, 255, 255, 1];
}
const isPicture = (el) => /^(IMG|VIDEO|CANVAS|SVG)$/i.test(el.tagName);
const hasPicture = (el, style) => isPicture(el) || style.backgroundImage !== "none";

/* Whether something drawn over a place hides it. */
function covers(el) {
  const style = styleOf(el);
  if (style.visibility !== "visible" || Number(style.opacity) < 0.5) return false;
  const back = colour(style.backgroundColor);
  return hasPicture(el, style) || (!!back && back[3] > 0.8);
}
/* Whether what a style sheet adds to an element (its ::before and ::after) is laid over a place and hides it. */
function addsCover(el, rect) {
  return ["::before", "::after"].some((name) => {
    const style = window.getComputedStyle(el, name);
    if (!style || !style.content || /^(none|normal)$/.test(style.content) || style.position === "static" || Number(style.zIndex) < 0) return false;
    if (style.visibility !== "visible" || Number(style.opacity) < 0.5) return false;
    const back = colour(style.backgroundColor);
    const hides = style.backgroundImage !== "none" || (!!back && back[3] > 0.8);
    return hides && parseFloat(style.width) > rect.width / 2 && parseFloat(style.height) > rect.height / 2;
  });
}
/* Whether text stands out from what is behind it. True when that can't be told (a picture, say). */
function standsOut(el, behind) {
  const style = styleOf(el);
  if (clippedToText(style)) return true;
  const ink = colour(textColour(style));
  if (!ink) return true;
  const layers = [];
  for (const box of behind.concat(pageBody() || [], html)) {
    const boxStyle = styleOf(box);
    if (hasPicture(box, boxStyle)) return true;
    const back = colour(boxStyle.backgroundColor);
    if (!back) return true;
    layers.push(back);
    if (back[3] > 0.95) break;
  }
  const ground = layers.reverse().reduce((under, layer) => over(layer, under), paper());
  return contrast(over(ink, ground), ground) >= 1.2;
}
/* Whether all a style sheet adds to a box is see-through (a paper grain over a page), with something added. */
function addsOnlyFaint(el) {
  const added = ["::before", "::after"]
    .map((name) => window.getComputedStyle(el, name))
    .filter((style) => style && style.content && !/^(none|normal)$/.test(style.content));
  return added.length > 0 && added.every((style) => Number(style.opacity) < 0.5);
}
/* Whether something between a place's text and a box around it is sent behind that box. */
function sentBehind(holder, around) {
  for (let box = holder; box && box !== around; box = box.parentElement) {
    const style = styleOf(box);
    if (Number(style.zIndex) < 0 || /^matrix3d/.test(style.transform)) return true;
  }
  return false;
}
/*
 * The pointer finds a box above its own text for what a style sheet lays over the whole page from it (body::after). Only
 * then, and only where that layer is see-through, is the box's own ground not taken to cover the text: a ground is
 * painted behind what the box holds. (Any other box found above is, as before: a later line of a box within a line, or
 * an added cover this can't measure.)
 */
const onlyFaintlyOver = (holder, el) => el.contains(holder) && styleOf(el).display !== "inline" && addsOnlyFaint(el) && !sentBehind(holder, el);
/* Whether the middle of a place, brought into view, shows the text that is there. */
function showsAt(rect, part) {
  const x = Math.min(Math.max((rect.left + rect.right) / 2, 0), window.innerWidth - 1);
  const y = Math.min(Math.max((rect.top + rect.bottom) / 2, 0), window.innerHeight - 1);
  const stack = elementsAt(x, y).filter((el) => !ours.has(el));
  let holder = part.el;
  while (styleOf(holder).display === "contents") holder = holder.parentElement;
  const mine = stack.indexOf(holder);
  const covering = (el) => !onlyFaintlyOver(holder, el) && covers(el);
  if (mine < 0 || stack.slice(0, mine).some(covering) || stack.slice(0, mine + 1).some((el) => addsCover(el, rect))) return false;
  return part.drawn || standsOut(part.el, stack.slice(mine));
}
/* Looks at every line of a place, scrolled to. */
const MAX_LOOKS = 200;
function* isSeen(parts) {
  if (!(yield* isReachable(parts))) return false;
  let looks = 0;
  letPointerFindAll(true);
  try {
    for (const part of parts) {
      const count = rectsOf(part).length;
      if (count === 0) return false;
      for (let i = 0; i < count; i++) {
        yield;
        if (++looks > MAX_LOOKS) return false;
        let rect = rectsOf(part)[i];
        const middle = (rect.top + rect.bottom) / 2;
        const inView = middle > 60 && middle < window.innerHeight - 60;
        if (!inView || !showsAt(rect, part)) {
          yield* bringIntoView(part, i);
          rect = rectsOf(part)[i];
          if (!rect || !showsAt(rect, part)) return false;
        }
      }
    }
    return true;
  } finally {
    letPointerFindAll(false);
  }
}

/* ---------- marks ---------- */

/* Our own elements: never taken for the page's. */
const ours = new Set();
const RULES = [
  "* { scroll-behavior: auto !important; -webkit-user-select: auto !important; user-select: auto !important }",
  "[" + LINK + "] { cursor: pointer }",
  "[" + LINK + "]:focus-visible { outline: 2px solid #f5a524 !important; outline-offset: 2px }",
];
const PAINTS = {
  "om-mark": "background-color: rgba(245, 165, 36, 0.32)",
  "om-bookmark": "background-color: rgba(96, 165, 250, 0.4)",
  "om-note": "text-decoration: underline; text-decoration-color: #f5a524; text-decoration-thickness: 2px",
  "om-found": "background-color: rgba(245, 165, 36, 0.6)",
};
function addSheet(parent, before) {
  const style = makeElement("style");
  if (nonce) style.nonce = nonce;
  ours.add(style);
  parent.insertBefore(style, before);
  return style.sheet;
}
const addRule = (to, rule) => {
  try {
    to.insertRule(rule, to.cssRules.length);
    return true;
  } catch (e) {
    return false;
  }
};
const sheet = addSheet(html.querySelector("head") || html, null);
RULES.forEach((rule) => addRule(sheet, rule));

/*
 * What lets the pointer through isn't found at a point, and can lie over words. While a place is looked at, nothing lets
 * it through. The page must not be able to tell, or it could move its cover aside just then: so there is no attribute,
 * only a rule that comes and goes. It is in a layer of the first sheet there is, as what such a layer calls important
 * goes before what any other sheet does, and by itself for web views that know no layers.
 */
const firstSheet = addSheet(html, html.firstChild);
const FIND_ALL = "*, *::before, *::after { pointer-events: auto !important; transition: none !important }";
function letPointerFindAll(on) {
  if (on) ["@layer { " + FIND_ALL + " }", FIND_ALL].forEach((rule) => addRule(firstSheet, rule));
  else while (firstSheet && firstSheet.cssRules.length) firstSheet.deleteRule(0);
}
/* An element's own style goes before any sheet: there, it isn't important any more. */
function weakenOwnStyles() {
  html.querySelectorAll("[style]").forEach((el) => {
    for (const name of ["pointer-events", "transition-property", "transition-duration", "transition-delay"]) {
      if (el.style.getPropertyPriority(name)) el.style.setProperty(name, el.style.getPropertyValue(name));
    }
  });
}

const paintsRanges =
  !!window.CSS && !!CSS.highlights && typeof Highlight === "function" && Object.keys(PAINTS).map((name) => addRule(sheet, "::highlight(" + name + ") { " + PAINTS[name] + " }")).every(Boolean);

/* Where ranges can't be painted: boxes laid over them, which the pointer goes through. */
const layers = {};
const plainBox = (css) => {
  const box = makeElement("div");
  box.style.cssText = ("all: initial; position: absolute; pointer-events: none; " + css).replace(/;|$/g, " !important;");
  ours.add(box);
  return box;
};
const BOXES = { "om-mark": "background: rgba(245, 165, 36, 0.32)", "om-bookmark": "background: rgba(96, 165, 250, 0.4)", "om-note": "border-bottom: 2px solid #f5a524; box-sizing: border-box", "om-found": "background: rgba(245, 165, 36, 0.5)" };
function layBoxes(name, parts) {
  if (layers[name]) {
    Array.from(layers[name].el.children).concat(layers[name].el).forEach((el) => ours.delete(el));
    layers[name].el.remove();
  }
  delete layers[name];
  if (!parts.length) return;
  const layer = plainBox("left: 0; top: 0; width: 0; height: 0; z-index: 2147483647");
  html.appendChild(layer);
  const origin = layer.getBoundingClientRect();
  for (const part of parts) {
    for (const r of rectsOf(part)) {
      layer.appendChild(plainBox(BOXES[name] + "; left: " + (r.left - origin.left) + "px; top: " + (r.top - origin.top) + "px; width: " + r.width + "px; height: " + r.height + "px"));
    }
  }
  layers[name] = { el: layer, parts };
}
function paint(name, parts) {
  if (!paintsRanges) return layBoxes(name, parts);
  if (parts.length) CSS.highlights.set(name, new Highlight(...parts.map((p) => p.range)));
  else CSS.highlights.delete(name);
}
const layAgain = () => Object.keys(layers).forEach((name) => layBoxes(name, layers[name].parts));

let wanted = [];
let marks = [];
/* Words are found by their letters: the brackets or full stop selected with a bookmark are taken in again. */
function withEnds(parts, words) {
  const punctuation = "[^\\p{L}\\p{N}\\s]*";
  const opening = new RegExp("^" + punctuation, "u").exec(words)[0];
  const closing = new RegExp(punctuation + "$", "u").exec(words)[0];
  const first = parts[0].range;
  const last = parts[parts.length - 1].range;
  if (opening && first.startContainer.data && first.startContainer.data.slice(0, first.startOffset).endsWith(opening)) first.setStart(first.startContainer, first.startOffset - opening.length);
  if (closing && last.endContainer.data && last.endContainer.data.startsWith(closing, last.endOffset)) last.setEnd(last.endContainer, last.endOffset + closing.length);
}
function* placeMarks() {
  const placed = [];
  for (const m of wanted) {
    // A bookmark is the one with these neighbours, whole; else found as a note's passage is.
    const parts = (m.context && (yield* bookmarkParts(m.quote, m.context, isReachable, true))) || (yield* placesOf(m.quote, isReachable));
    if (parts && m.bookmark) withEnds(parts, m.quote);
    if (parts) placed.push({ id: m.id, note: m.note, bookmark: !!m.bookmark, parts });
    /* What is found is marked, even if the rest takes too long. */
    marks = placed;
  }
}
function mark() {
  marks = [];
  start("marks", placeMarks(), () => {
    const all = (list) => [].concat(...list.map((m) => m.parts));
    paint("om-mark", all(marks.filter((m) => !m.bookmark)));
    paint("om-bookmark", all(marks.filter((m) => m.bookmark)));
    paint("om-note", all(marks.filter((m) => m.note)));
  });
}

const plainRect = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
/* The mark under the pointer: one with the learner's own words before one without. */
function markAt(x, y) {
  const holds = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const hits = [];
  const began = now();
  for (const m of marks) {
    if (now() - began > 20) break;
    for (const part of m.parts) {
      const rect = rectsOf(part).find(holds);
      if (rect) hits.push({ id: m.id, note: m.note, rect: plainRect(rect) });
    }
  }
  return hits.find((h) => h.note) || hits[0] || null;
}

/* ---------- finding ---------- */

/* Bookmarks follow the first readable line, ignoring a floating menu or header. */
function floating(el) {
  for (let box = el; box && box !== html; box = box.parentElement) {
    if (/^(fixed|sticky)$/.test(boxOf(box).position)) return true;
  }
  return false;
}

/* The letters just before and after what is selected, to tell it from the same words elsewhere. */
function* around() {
  const picked = window.getSelection();
  if (!picked || picked.isCollapsed || !picked.rangeCount) return null;
  const range = picked.getRangeAt(0);
  const read = yield* pageText();
  let from = -1;
  let to = -1;
  for (const piece of read.pieces) {
    yield;
    const node = piece.drawing || piece.node;
    if (piece.end === piece.start || !range.intersectsNode(node)) continue;
    let first = piece.start;
    let last = piece.end;
    if (!piece.drawing && node === range.startContainer) while (first < last && read.at[first] < range.startOffset) first++;
    if (!piece.drawing && node === range.endContainer) while (last > first && read.at[last - 1] >= range.endOffset) last--;
    if (first === last) continue;
    if (from < 0) from = first;
    to = last;
  }
  if (from < 0) return null;
  return {
    words: read.letters.slice(from, Math.min(to, from + 48)),
    before: read.letters.slice(Math.max(0, from - 48), from),
    after: read.letters.slice(to, to + 48)
  };
}

/* Rank repetitions by matching neighbours before moving the page to test visibility. */
function* bookmarkParts(quote, context, test = isSeen, whole = false) {
  const read = yield* pageText();
  const letters = read.letters;
  const key = bare(quote);
  for (const words of whole ? [key] : [key, key.slice(0, 16)]) {
    if (!words.length) return null;
    const matches = [];
    let from = yield* indexIn(letters, words, 0);
    while (from >= 0) {
      yield;
      const end = from + words.length;
      const part = partsOf(read, from, from + 1)[0];
      if (!floating(part.el)) {
        let l = 0, r = 0;
        while (l < context.before.length && letters[from - l - 1] === context.before[context.before.length - l - 1]) l++;
        const next = key.slice(words.length) + context.after;
        while (r < next.length && letters[end + r] === next[r]) r++;
        matches.push({ from, score: l + r });
        matches.sort((a, b) => b.score - a.score);
        if (matches.length > MAX_PLACES) matches.pop();
        if (l + r === context.before.length + next.length) break;
      }
      from = yield* indexIn(letters, words, from + 1);
    }
    for (const match of matches) {
      const parts = partsOf(read, match.from, match.from + words.length);
      if (yield* test(parts)) return parts;
    }
    if (key.length <= 16) break;
  }
  return null;
}

function* alignTop(part) {
  yield* bringIntoView(part, 0);
  const first = () => rectsOf(part)[0];
  for (let box = part.el; box && !isThePage(box); box = box.parentElement) {
    if (/auto|scroll/.test(boxOf(box).down) && box.scrollHeight > box.clientHeight) {
      box.scrollTop += first().top - box.getBoundingClientRect().top - box.clientTop;
    }
  }
  window.scrollBy(0, first().top);
  forgetBoxes();
  /* A sticky header may only have become pinned after the jump. */
  for (let n = 0; n < 4; n++) {
    const rect = first();
    const x = (rect.left + rect.right) / 2;
    const y = (rect.top + rect.bottom) / 2;
    const cover = elementsAt(x, y).find((el) => /^(fixed|sticky)$/.test(boxOf(el).position));
    if (!cover) break;
    const bottom = cover.getBoundingClientRect().bottom;
    if (bottom <= rect.top || bottom >= window.innerHeight) break;
    window.scrollBy(0, rect.top - bottom);
    forgetBoxes();
  }
}

let pointedOut = 0;
function* find(quote, top) {
  const locate = () => top ? bookmarkParts(quote, top) : placesOf(quote, isSeen);
  const before = [window.pageXOffset, window.pageYOffset];
  let opened = [];
  let parts = null;
  try {
    parts = yield* locate();
    if (!parts) {
      /* Perhaps in a part of the page that opens with a click. */
      opened = Array.from(html.querySelectorAll("details:not([open])"));
      opened.forEach((el) => el.setAttribute("open", ""));
      if (opened.length) {
        forget();
        parts = yield* locate();
      }
    }
    if (parts) yield* (top ? alignTop(parts[0]) : bringIntoView(parts[0], 0));
    return parts;
  } finally {
    /* Not found, or given up: as it was. */
    if (!parts) {
      opened.forEach((el) => el.removeAttribute("open"));
      window.scrollTo(before[0], before[1]);
    }
    if (opened.length) forget();
    forgetBoxes();
  }
}
function pointOut(parts) {
  paint("om-found", parts);
  clearTimeout(pointedOut);
  pointedOut = setTimeout(() => paint("om-found", []), 2600);
}

/* ---------- what the app says ---------- */

const isMark = (m) => !!m && Number.isInteger(m.id) && typeof m.quote === "string";
window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== app || !m || m.om !== 1) return;
  if (m.type === "marks" && Array.isArray(m.marks)) {
    wanted = m.marks.filter(isMark).slice(0, MAX_MARKS);
    mark();
  }
  if (m.type === "where") {
    start("where", around(), (place) => {
      say(Object.assign({ type: "place", seq: m.seq, words: "", before: "", after: "" }, place));
    });
  }
  if (m.type === "find" && typeof m.quote === "string") {
    start("find", find(m.quote, m.top), (parts) => {
      if (parts) pointOut(parts);
      say({ type: "found", seq: m.seq, seen: !!parts });
    });
  }
});

/* ---------- what the learner does ---------- */

/* A selection's text: what can be seen of it, formulas as their TeX, blocks apart. */
function* selectedText(range) {
  if (!range) return "";
  let out = "";
  let block = null;
  const { pieces } = yield* pageText();
  for (const piece of pieces) {
    yield;
    if (!range.intersectsNode(piece.drawing || piece.node)) continue;
    let part = piece.text;
    if (piece.drawing) part = "$" + part + "$";
    else {
      const to = range.endContainer === piece.node ? range.endOffset : part.length;
      const from = range.startContainer === piece.node ? range.startOffset : 0;
      part = part.slice(from, Math.min(to, from + MAX_TEXT * 2));
    }
    if (out && piece.block !== block) out += "\n";
    block = piece.block;
    out += part;
    if (out.length > MAX_TEXT * 2) break;
  }
  return out.replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, MAX_TEXT);
}

let scrollSaid = 0;
let scrolledSince = false;
const scrollPosition = () => window.pageXOffset + "," + window.pageYOffset;

let saidSelection = false;
/* How far the page was scrolled when a selection was said: a scroll to there is already in what was said. */
let saidAt = "";
function saySelection() {
  scrolledSince = false;
  saidAt = scrollPosition();
  const selection = window.getSelection();
  const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null;
  start("selection", selectedText(range), (words) => {
    if (!words && !saidSelection) return;
    saidSelection = !!words;
    say({ type: "selection", text: words || "", rect: words ? plainRect(range.getBoundingClientRect()) : null });
  });
}
/* Said once it has settled: the button is up, or no key has moved it (nor the page under it) for a moment. */
let pressed = false;
let settling = 0;
const settle = (wait) => {
  clearTimeout(settling);
  settling = setTimeout(() => {
    settling = 0;
    saySelection();
  }, wait);
};
window.addEventListener("mousedown", () => { pressed = true; }, true);
window.addEventListener("mouseup", () => { pressed = false; settle(60); }, true);
window.addEventListener("selectionchange", () => { if (!pressed) settle(220); }, true);

window.addEventListener("scroll", (e) => {
  if (e.target === document && scrollPosition() === saidAt) return;
  saidAt = "";
  if (settling) settle(220);
  scrolledSince = true;
  if (scrollSaid) return;
  const tell = () => {
    scrollSaid = 0;
    if (!scrolledSince) return;
    scrolledSince = false;
    say({ type: "scrolled" });
    scrollSaid = setTimeout(tell, 120);
  };
  tell();
  layAgain();
}, true);

/* The page is laid out anew: its text is read again, and marked. */
let layout = 0;
const laidOut = () => {
  forget();
  clearTimeout(layout);
  layout = setTimeout(() => { if (wanted.length) mark(); }, 150);
};
window.addEventListener("resize", laidOut);
window.addEventListener("toggle", laidOut, true);

const linkAt = (e) => (e.target instanceof Element ? e.target.closest("[" + LINK + "]") : null);
/* The link the app was last told of: when the keyboard comes back from the app, it is there again. */
let toldOf = null;
window.addEventListener("focus", (e) => {
  if (e.target === window && toldOf) toldOf.focus();
  toldOf = null;
});
const tellOfLink = (link) => say({ type: "link", href: (link.getAttribute(LINK) || "").slice(0, MAX_HREF) });
/* What a link to a place in this same page ("#notes") goes to. Gone to here: the app's Back isn't for it. */
function placeInPage(href) {
  if (!/^#./.test(href)) return null;
  let id = href.slice(1);
  try { id = decodeURIComponent(id); } catch (e) { /* as it is written */ }
  return html.querySelector("[id=" + JSON.stringify(id) + "]");
}
const nothingSelected = () => window.getSelection().isCollapsed;
let opening = 0;
window.addEventListener("click", (e) => {
  clearTimeout(opening);
  const anchor = e.target instanceof Element ? e.target.closest("a") : null;
  if (anchor) e.preventDefault();
  const link = linkAt(e);
  if (link) return nothingSelected() ? tellOfLink(link) : undefined;
  const place = anchor && placeInPage(anchor.getAttribute("href") || "");
  if (place) return place.scrollIntoView();
  if (e.detail > 1) return;
  const hit = markAt(e.clientX, e.clientY);
  /* The first click of two is the start of a selection, and a click on what is selected lets go of it only afterwards. */
  if (hit) opening = setTimeout(() => { if (nothingSelected()) say({ type: "mark", id: hit.id, rect: hit.rect, click: true }); }, 280);
}, true);

let pointed = null;
const pointAt = (hit) => {
  if ((hit && hit.id) === (pointed && pointed.id)) return;
  pointed = hit;
  html.style.cursor = hit ? "pointer" : "";
  say({ type: "mark", id: hit ? hit.id : null, rect: hit ? hit.rect : null, click: false });
};
let moving = 0;
window.addEventListener("mousemove", (e) => {
  if (!e.buttons) pressed = false;
  if (moving || !marks.length) return;
  moving = requestAnimationFrame(() => {
    moving = 0;
    pointAt(markAt(e.clientX, e.clientY));
  });
}, true);
html.addEventListener("mouseleave", () => pointAt(null));

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") say({ type: "key", key: "Escape" });
  /* Not stopped: in a browser its own find opens, and looks in here too. */
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") say({ type: "key", key: "find" });
  const link = e.key === "Enter" && !e.repeat ? linkAt(e) : null;
  if (!link) return;
  toldOf = link;
  tellOfLink(link);
}, true);

/* ---------- ready ---------- */

/* A page saved while it showed a message over itself can be left unable to scroll. */
function letItScroll() {
  const body = pageBody();
  if (!body || ![html, body].some((el) => /hidden|clip/.test(styleOf(el).overflowY))) return;
  html.style.setProperty("overflow", "auto", "important");
  body.style.setProperty("overflow", "visible", "important");
}
/* On load, not before: a frame that went elsewhere while it loaded never says it. */
window.addEventListener("load", () => {
  letItScroll();
  weakenOwnStyles();
  /* Links have lost their addresses, and with them their place among what Tab goes to. */
  html.querySelectorAll("[" + LINK + "]").forEach((link) => {
    link.setAttribute("tabindex", "0");
    link.setAttribute("role", "link");
  });
  forget();
  say({ type: "ready" });
});
})();`;
