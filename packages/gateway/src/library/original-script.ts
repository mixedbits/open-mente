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

/* ---------- the page's words, as they are compared ---------- */

/* Letters and digits only, in small letters, as quoteInText compares (library/reader.ts): a letter and its accents at a time. */
const CLUSTERS = /\P{M}\p{M}*|\p{M}+/gu;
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

/* Whether scrolling this element is scrolling the page: what is said of the body goes for the page, unless html says something itself. */
const isThePage = (el) => el === html || (el === pageBody() && styleOf(html).overflowY === "visible");

/* How far a box's contents reach, from its own left or top edge, when scrolled all the way. */
function reach(el, style, across) {
  const view = across ? el.clientWidth : el.clientHeight;
  const all = across ? el.scrollWidth : el.scrollHeight;
  const backwards = across && style.direction === "rtl";
  return backwards ? [view - all, view] : [0, all];
}
/* The same for the page: as far as it scrolls, or as the window shows when it doesn't scroll that way. */
function pageReach(across) {
  const body = pageBody();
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
  for (let box = el; box && !isThePage(box) && share > 0; box = box.parentElement) {
    const style = styleOf(box);
    const holds = style.position !== "static" || style.transform !== "none";
    const escapes = (placed === "absolute" && !holds) || (placed === "fixed" && style.transform === "none");
    if (escapes) continue;
    const overflow = across ? style.overflowX : style.overflowY;
    if (style.display !== "inline" && style.display !== "contents" && overflow !== "visible") {
      const edges = box.getBoundingClientRect();
      const start = (across ? edges.left + box.clientLeft : edges.top + box.clientTop);
      const size = across ? box.clientWidth : box.clientHeight;
      if (overflow === "auto" || overflow === "scroll") {
        if (size < TINY) return 0;
        const scrolled = across ? box.scrollLeft : box.scrollTop;
        const [first, last] = reach(box, style, across);
        keep(start - scrolled + first, start - scrolled + last);
        from = start;
        to = start + size;
      } else keep(start, start + size);
    }
    placed = style.position;
  }
  if (placed === "fixed") keep(0, across ? window.innerWidth : window.innerHeight);
  else {
    const scrolled = across ? window.pageXOffset : window.pageYOffset;
    const [first, last] = pageReach(across);
    keep(first - scrolled, last - scrolled);
  }
  return share;
}
const onThePage = (rect, el) => rect.height >= TINY && rect.width > 0 && reachable(rect, el, true) > 0.85 && reachable(rect, el, false) > 0.5;

/* ---------- the page's text ---------- */

const NOT_TEXT = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "SELECT", "OPTION", "SVG", "TITLE"]);

/* A formula as its TeX, as the saved copy has it (texOf in library/reader.ts). */
const BLANK_TEX = /\\[hv]?phantom\s*\{[^{}]*\}|\\(?:text|page)?color(?:box)?\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}/g;
function texOf(math) {
  const note = Array.from(math.querySelectorAll("annotation")).find((a) => /tex/i.test(a.getAttribute("encoding") || ""));
  const tex = (note ? note.textContent : math.getAttribute("alttext")) || "";
  return tex.replace(BLANK_TEX, "").replace(/(^|[^\\])%.*$/gm, "$1").replace(/\s+/g, " ").trim();
}
const isFormula = (el) => el.tagName.toUpperCase() === "MATH";
/* Words written out in a formula: more than a formula's picture can vouch for. */
const readsAsWords = (tex) => /[a-z]{4,}[^a-z]+[a-z]{4,}/i.test(tex.replace(/\\[a-z]+/gi, ""));
/* What draws a formula for the eye: itself, or the picture or letters a page puts beside a hidden one. Null when nothing does. */
function drawingOf(math, tex) {
  const box = math.getBoundingClientRect();
  if (box.height >= TINY && styleOf(math).visibility === "visible" && isShown(math) && onThePage(box, math)) return math;
  if (readsAsWords(tex)) return null;
  let around = math.parentElement;
  for (let up = 0; around && up < 3; up++, around = around.parentElement) {
    const picture = Array.from(around.querySelectorAll("img")).find((img) => bare(img.getAttribute("alt") || "") === bare(tex));
    const drawing = picture || around.querySelector(".katex-html");
    if (drawing) return isShown(drawing) && onThePage(drawing.getBoundingClientRect(), drawing) ? drawing : null;
  }
  return null;
}
/* Whether nothing around an element hides it, as far as styles say. */
function isShown(el) {
  let opacity = 1;
  for (let box = el; box; box = box.parentElement) {
    const style = styleOf(box);
    opacity *= Number(style.opacity);
    if (hidesAll(style) || opacity < 0.1) return false;
  }
  return true;
}

/*
 * The text a reader can see, in order. pieces: each run of it, with its node and the block it is in ("node" is the
 * formula for a formula). letters: all of it as it is compared; for each of them, which piece it is from (of), and where
 * in it (at, and len long). Made when first needed, and again when the page is laid out anew.
 */
let text = null;
const forget = () => { text = null; };

function readText() {
  const pieces = [];
  const of = [];
  const at = [];
  const len = [];
  const found = [];
  const add = (piece) => {
    pieces.push(piece);
    let offset = 0;
    for (const cluster of piece.text.match(CLUSTERS) || []) {
      const letters = lettersIn(cluster);
      for (let i = 0; i < letters.length; i++) {
        of.push(pieces.length - 1);
        at.push(offset);
        len.push(cluster.length);
      }
      found.push(letters);
      offset += cluster.length;
    }
  };
  const addFormula = (math, block) => {
    const tex = texOf(math);
    const drawing = tex && drawingOf(math, tex);
    if (drawing) add({ node: math, text: tex, block, drawing });
  };
  const range = makeRange();
  const isOnPage = (node, el) => {
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).some((rect) => onThePage(rect, el));
  };
  const walk = (el, around, opacityAround) => {
    const style = styleOf(el);
    const opacity = opacityAround * Number(style.opacity);
    if (isFormula(el) && texOf(el)) return addFormula(el, around);
    if (hidesAll(style) || opacity < 0.1) {
      /* A formula can be hidden beside the picture that draws it. */
      return el.querySelectorAll("math").forEach((math) => addFormula(math, around));
    }
    let block = /^(inline|contents|ruby|math)/.test(style.display) ? around : el;
    const closed = el.tagName === "DETAILS" && !el.hasAttribute("open");
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) {
        if (closed || !drawsText(style)) continue;
        /* Space between words is kept, for what a selection says. */
        if (!/\S/.test(child.data) || isOnPage(child, el)) add({ node: child, text: child.data, block, drawing: null });
      } else if (child.nodeType === 1) {
        if (child.tagName === "BR") block = { after: child };
        else if (!NOT_TEXT.has(child.tagName.toUpperCase()) && (!closed || child.tagName === "SUMMARY")) walk(child, block, opacity);
      }
    }
  };
  const body = pageBody();
  if (body) walk(body, body, Number(styleOf(html).opacity));
  return { pieces, of, at, len, letters: found.join("") };
}
const pageText = () => text || (text = readText());

/* ---------- places ---------- */

/* The letters from..to of the page's text, as one range for each piece they are in. */
function partsOf(from, to) {
  const { pieces, of, at, len } = pageText();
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
const isReachable = (parts) => parts.every((part) => rectsOf(part).every((rect) => onThePage(rect, part.el)));

/* The first place after the given letter where these words are, and pass the test. */
const MAX_PLACES = 20;
function placeOf(words, after, test) {
  const { letters } = pageText();
  if (words.length < 3) return null;
  let from = letters.indexOf(words, after);
  for (let tries = 0; from >= 0 && tries < MAX_PLACES; tries++) {
    const parts = partsOf(from, from + words.length);
    if (test(parts)) return { parts, end: from + words.length };
    from = letters.indexOf(words, from + 1);
  }
  return null;
}
/*
 * Where a quote is: its words in a row or, for one of several lines (each from a block of the saved copy, which leaves
 * out what is between them), each line after the one before it. Null when any of it isn't there.
 */
function placesOf(quote, test) {
  const whole = placeOf(bare(quote), 0, test);
  if (whole) return whole.parts;
  const lines = quote.split("\n").map(bare).filter(Boolean);
  if (lines.length < 2) return null;
  let parts = [];
  let after = 0;
  for (const line of lines) {
    const place = placeOf(line, after, test);
    if (!place) return null;
    parts = parts.concat(place.parts);
    after = place.end;
  }
  return parts;
}

/* Scrolls what has to be scrolled for a place to be in the middle of the view. */
function bringIntoView(part, which) {
  const place = () => rectsOf(part)[which] || part.range.getBoundingClientRect();
  for (let box = part.el; box && !isThePage(box); box = box.parentElement) {
    const style = styleOf(box);
    const edges = box.getBoundingClientRect();
    const rect = place();
    if (/auto|scroll/.test(style.overflowY)) box.scrollTop += (rect.top + rect.bottom) / 2 - (edges.top + edges.bottom) / 2;
    if (/auto|scroll/.test(style.overflowX) && (rect.left < edges.left || rect.right > edges.right)) box.scrollLeft += rect.left - edges.left - 16;
  }
  const rect = place();
  const aside = rect.left < 0 || rect.right > window.innerWidth ? rect.left - 16 : 0;
  window.scrollBy(aside, (rect.top + rect.bottom) / 2 - window.innerHeight / 2);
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
/* Whether the middle of a place, brought into view, shows the text that is there. */
function showsAt(rect, part) {
  const x = Math.min(Math.max((rect.left + rect.right) / 2, 0), window.innerWidth - 1);
  const y = Math.min(Math.max((rect.top + rect.bottom) / 2, 0), window.innerHeight - 1);
  const stack = elementsAt(x, y).filter((el) => !ours.has(el));
  let holder = part.el;
  while (styleOf(holder).display === "contents") holder = holder.parentElement;
  const mine = stack.indexOf(holder);
  if (mine < 0 || stack.slice(0, mine).some(covers)) return false;
  return part.drawn || standsOut(part.el, stack.slice(mine));
}
/* Looks at every line of a place, scrolled to. */
const MAX_LOOKS = 200;
function isSeen(parts) {
  if (!isReachable(parts)) return false;
  let looks = 0;
  /* What lets the pointer through is found at a point too, while this is looked at. */
  html.setAttribute("data-om-looking", "");
  try {
    for (const part of parts) {
      const count = rectsOf(part).length;
      if (count === 0) return false;
      for (let i = 0; i < count; i++) {
        if (++looks > MAX_LOOKS) return false;
        let rect = rectsOf(part)[i];
        const middle = (rect.top + rect.bottom) / 2;
        const inView = middle > 60 && middle < window.innerHeight - 60;
        if (!inView || !showsAt(rect, part)) {
          bringIntoView(part, i);
          rect = rectsOf(part)[i];
          if (!rect || !showsAt(rect, part)) return false;
        }
      }
    }
    return true;
  } finally {
    html.removeAttribute("data-om-looking");
  }
}

/* ---------- marks ---------- */

/* Our own elements: never taken for the page's. */
const ours = new Set();
const RULES = [
  "* { scroll-behavior: auto !important; -webkit-user-select: auto !important; user-select: auto !important }",
  "[" + LINK + "] { cursor: pointer }",
  "html[data-om-looking] * { pointer-events: auto !important }",
];
const PAINTS = {
  "om-mark": "background-color: rgba(245, 165, 36, 0.32)",
  "om-note": "text-decoration: underline; text-decoration-color: #f5a524; text-decoration-thickness: 2px",
  "om-found": "background-color: rgba(245, 165, 36, 0.6)",
};
const sheet = (() => {
  const style = makeElement("style");
  if (nonce) style.nonce = nonce;
  ours.add(style);
  (html.querySelector("head") || html).appendChild(style);
  return style.sheet;
})();
const addRule = (rule) => {
  try {
    sheet.insertRule(rule, sheet.cssRules.length);
    return true;
  } catch (e) {
    return false;
  }
};
RULES.forEach(addRule);
const paintsRanges =
  !!window.CSS && !!CSS.highlights && typeof Highlight === "function" && Object.keys(PAINTS).map((name) => addRule("::highlight(" + name + ") { " + PAINTS[name] + " }")).every(Boolean);

/* Where ranges can't be painted: boxes laid over them, which the pointer goes through. */
const layers = {};
const plainBox = (css) => {
  const box = makeElement("div");
  box.style.cssText = ("all: initial; position: absolute; pointer-events: none; " + css).replace(/;|$/g, " !important;");
  ours.add(box);
  return box;
};
const BOXES = { "om-mark": "background: rgba(245, 165, 36, 0.32)", "om-note": "border-bottom: 2px solid #f5a524; box-sizing: border-box", "om-found": "background: rgba(245, 165, 36, 0.5)" };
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
function mark() {
  marks = [];
  for (const m of wanted) {
    const parts = placesOf(m.quote, isReachable);
    if (parts) marks.push({ id: m.id, note: m.note, parts });
  }
  const all = (list) => [].concat(...list.map((m) => m.parts));
  paint("om-mark", all(marks));
  paint("om-note", all(marks.filter((m) => m.note)));
}

const plainRect = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
/* The mark under the pointer: one with the learner's own words before one without. */
function markAt(x, y) {
  const holds = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const hits = [];
  for (const m of marks) {
    for (const part of m.parts) {
      const rect = rectsOf(part).find(holds);
      if (rect) hits.push({ id: m.id, note: m.note, rect: plainRect(rect) });
    }
  }
  return hits.find((h) => h.note) || hits[0] || null;
}

/* ---------- finding ---------- */

let pointedOut = 0;
function find(quote) {
  const before = [window.pageXOffset, window.pageYOffset];
  let parts = placesOf(quote, isSeen);
  if (!parts) {
    /* Perhaps in a part of the page that opens with a click. */
    const closed = Array.from(html.querySelectorAll("details:not([open])"));
    closed.forEach((el) => el.setAttribute("open", ""));
    if (closed.length) {
      forget();
      parts = placesOf(quote, isSeen);
      if (!parts) closed.forEach((el) => el.removeAttribute("open"));
      forget();
    }
  }
  if (!parts) {
    window.scrollTo(before[0], before[1]);
    return false;
  }
  bringIntoView(parts[0], 0);
  paint("om-found", parts);
  clearTimeout(pointedOut);
  pointedOut = setTimeout(() => paint("om-found", []), 2600);
  return true;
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
  if (m.type === "find" && typeof m.quote === "string") {
    let seen = false;
    try {
      seen = find(m.quote);
    } finally {
      say({ type: "found", seq: m.seq, seen });
    }
  }
});

/* ---------- what the learner does ---------- */

/* A selection's text: what can be seen of it, formulas as their TeX, blocks apart. */
function selectedText(range) {
  let out = "";
  let block = null;
  for (const piece of pageText().pieces) {
    if (!range.intersectsNode(piece.drawing || piece.node)) continue;
    let part = piece.text;
    if (piece.drawing) part = "$" + part + "$";
    else {
      const to = range.endContainer === piece.node ? range.endOffset : part.length;
      const from = range.startContainer === piece.node ? range.startOffset : 0;
      part = part.slice(from, to);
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
  const words = range ? selectedText(range) : "";
  if (!words && !saidSelection) return;
  saidSelection = !!words;
  say({ type: "selection", text: words, rect: words ? plainRect(range.getBoundingClientRect()) : null });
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
const sayLink = (link) => say({ type: "link", href: (link.getAttribute(LINK) || "").slice(0, MAX_HREF) });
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
  if (link) return nothingSelected() ? sayLink(link) : undefined;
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
  const link = e.key === "Enter" ? linkAt(e) : null;
  if (link) sayLink(link);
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
  /* Links have lost their addresses, and with them their place among what Tab goes to. */
  html.querySelectorAll("[" + LINK + "]").forEach((link) => {
    link.setAttribute("tabindex", "0");
    link.setAttribute("role", "link");
  });
  forget();
  say({ type: "ready" });
});
})();`;
