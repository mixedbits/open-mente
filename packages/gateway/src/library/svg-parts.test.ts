import { describe, expect, it } from "vitest";
import { filePartsByReference, inlinePartsByReference, MAX_PARTS_BY_REFERENCE } from "./svg-parts.ts";

const svg = (inside: string, before = "", root = "") => `${before}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${root}>${inside}</svg>`;
const count = (text: string | Uint8Array) => filePartsByReference(typeof text === "string" ? Buffer.from(text) : text);
const chain = (depth: number, part: (n: number) => string) => Array.from({ length: depth }, (_, n) => part(n)).join("");
const isTooMuch = (parts: number) => parts > MAX_PARTS_BY_REFERENCE;

describe("what an SVG draws by reference (OV2)", () => {
  it("counts an ordinary drawing as what it is", () => {
    expect(count(svg('<rect width="9"/>'))).toBe(0);
    expect(count(svg('<defs><path id="a" d="M0 0"/></defs><use xlink:href="#a"/><use href="#a"/>'))).toBe(2);
    expect(count(svg('<linearGradient id="g"><stop/><stop/></linearGradient><rect fill="url(#g)"/>'))).toBe(0);
    // As drawing programs write them: clips by class, entities for their namespaces, a picture inside.
    const drawn = svg(
      '<style>.cls-1{clip-path:url(#clip);}.cls-2{fill:#fff;}</style><defs><clipPath id="clip"><rect class="cls-2"/></clipPath></defs><g class="cls-1"><path/></g><image href="data:image/png;base64,AAAA"/><image href="https://x.test/a.png"/>',
      '<?xml version="1.0" encoding="utf-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]>',
      'xmlns:x="&ns_svg;"',
    );
    expect(count(drawn)).toBe(2);
    // A part that names one it is in draws nothing; so does one that names nothing.
    expect(count(svg('<g id="a"><use href="#a"/><use href="#none"/></g>'))).toBe(0);
  });

  it("sees a bomb however it is built", () => {
    const twice = (n: number, refer: (id: string) => string) => (n === 0 ? "<rect/>" : refer(`p${n - 1}`).repeat(2));
    const bombs: Record<string, string> = {
      use: svg(chain(20, (n) => `<g id="p${n}">${twice(n, (id) => `<use href="#${id}"/>`)}</g>`)),
      prefixed: `<s:svg xmlns:s="http://www.w3.org/2000/svg" xmlns:l="http://www.w3.org/1999/xlink">${chain(20, (n) => `<s:g id="p${n}">${twice(n, (id) => `<s:use l:href="&#35;${id}"/>`)}</s:g>`)}</s:svg>`,
      pattern: svg(chain(20, (n) => `<pattern id="p${n}">${twice(n, (id) => `<rect fill="url(#${id})"/>`)}</pattern>`)),
      mask: svg(chain(20, (n) => `<mask id="p${n}">${twice(n, (id) => `<rect style="mask: url( '#${id}' )"/>`)}</mask>`)),
      clip: svg(chain(20, (n) => `<clipPath id="p${n}">${twice(n, (id) => `<rect clip-path="url(#${id})"/>`)}</clipPath>`)),
      marker: svg(`<marker id="m">${"<circle/>".repeat(100)}</marker><path marker-mid="url(#m)" d="M0 0${"h1".repeat(2000)}"/>`),
      inheritedMarker: svg(`<marker id="m">${"<circle/>".repeat(100)}</marker><g marker-mid="url(#m)">${'<path d="M0 0h1h1h1h1h1"/>'.repeat(500)}</g>`),
      masks: svg(`<mask id="m"><rect/></mask>${'<rect mask="url(#m)"/>'.repeat(2000)}`),
      byStyle: svg(`<style>${chain(19, (n) => `.c${n + 1}{fill:u\\72l("#p${n}")}`)}</style>${chain(20, (n) => `<pattern id="p${n}">${`<rect class="c${n}"/>`.repeat(2)}</pattern>`)}`),
      byVariable: svg(`<style>${chain(19, (n) => `@media all{g > .c${n + 1}:not(.x){--x:url(#p${n})}}`)}</style>${chain(20, (n) => `<pattern id="p${n}"><g>${`<rect class="c${n}" fill="var(--x)"/>`.repeat(2)}</g></pattern>`)}`),
      circle: svg('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'),
      entity: svg(chain(20, (n) => `<g id="p${n}">${twice(n, (id) => `<use href="&h;${id}"/>`)}</g>`), '<!DOCTYPE svg [<!ENTITY h "#">]>'),
      markupInEntity: svg("&b;", '<!DOCTYPE svg [<!ENTITY a "<rect/>"><!ENTITY b "&a;&a;">]>'),
      defaultAttribute: svg("<use/>", '<!DOCTYPE svg [<!ATTLIST use href CDATA "#a">]>'),
      animated: svg('<g id="a"/><use><set attributeName="href" to="#a"/></use>'),
      svgInside: svg(`<image href=" da&#10;ta:image/svg+xml,x"/>`),
      styleInside: svg(`<style>@import "data:text/css,x";</style>`),
      styleSheet: `<?xml-stylesheet href="data:text/css,x"?>${svg("")}`,
      deep: svg("<g>".repeat(5000)),
    };
    for (const [name, bomb] of Object.entries(bombs)) expect(isTooMuch(count(bomb)), name).toBe(true);
    const wide = Buffer.from(`﻿${bombs.use}`, "utf16le");
    expect(isTooMuch(count(wide))).toBe(true);
    expect(isTooMuch(count(bombs.use!.replace("<svg", '<?xml version="1.0" encoding="utf-7"?><svg')))).toBe(true);
    for (const name of ["use", "pattern", "mask", "clip", "marker"]) expect(isTooMuch(inlinePartsByReference(`<p>${bombs[name]}</p>`)), name).toBe(true);
    // A browser moves this one in front of the table, where its part is the first of that name.
    expect(isTooMuch(inlinePartsByReference('<table><tr><td><svg><g id="a"/></svg></td></tr><svg><g id="a"/><use href="#a"/></svg></table>'))).toBe(true);
  });

  it("takes a moment for a large file, whatever it holds", () => {
    const parts = ["<rect/>", '<use href="#a"/>', "<g>", '<g id="a">', "<style>a{fill:url(#a)}</style>", '<a fill="url(#a)" id="a"/>', "&lt;", "<!--", "<![CDATA[", "<!", '<path d="h1h1h1" marker-mid="url(#a)"/>', "&x;", "<", "url(#", "</g>"];
    for (const part of parts) {
      for (const text of [svg(part.repeat(3_000_000 / part.length)), svg(part.repeat(3_000_000 / part.length), '<!DOCTYPE svg [<!ENTITY x "#a">]>')]) {
        const start = Date.now();
        count(text);
        expect(Date.now() - start, part).toBeLessThan(6000);
      }
    }
  }, 120_000);
});
