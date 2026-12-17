import { describe, expect, it } from "vitest";
import { CssTooTangled, NO_FILE, readCss } from "./original-css.ts";

const BASE = "https://site.test/css/main.css";
/** What is written: files as «address», imports as «+address rules». */
const read = (css: string) =>
  readCss(css, BASE)
    .map((p) => (typeof p === "string" ? p : "file" in p ? `«${p.file}${p.part}»` : `«+${p.sheet}${p.within.map((w) => ` ${w}`).join("")}»`))
    .join("");

describe("a page's styles, written anew (OV2)", () => {
  it("keeps ordinary styles as they mean", () => {
    const css = `:root { --a: 1.5rem; } .x > a:hover::before { content: "\\201C a\\"b"; margin: -.5em calc(1px + var(--a)) !important }
@media (400px <= width < 900px) { .y:nth-child(2n+1) { color: rgb(1 2 3 / 50%) } } @supports (display: grid) { #i\\:d { width: 50% } }`;
    const out = read(css);
    expect(out).toContain("--a: 1.5rem;");
    expect(out).toContain('content: "\u201ca\\22 b"; margin: -.5em calc(1px + var(--a)) !important');
    expect(out).toContain("(400px <= width <  900px)");
    expect(out).toContain("#i\\3a d {");
    expect(read('@property --x { syntax: "<length>"; }')).toBe('@property --x { syntax: "\\3c length>"; }');
  });

  it("makes a place for every picture and font, relative to its own sheet, and leaves any other address out", () => {
    expect(read("a{background:url(../i/a.png)}b{background:url( 'b.png' )}")).toBe("a{background:«https://site.test/i/a.png»}b{background:«https://site.test/css/b.png»}");
    expect(read("a{mask:url(sprite.svg#icon)}b{filter:url(#blur)}")).toBe("a{mask:«https://site.test/css/sprite.svg#icon»}b{filter:url(#blur)}");
    for (const address of ["javascript:alert(1)", "file:///etc/passwd", "about:blank", "", "chrome://x", "http://["]) expect(read(`a{b:url("${address}")}`)).toBe(`a{b:${NO_FILE}}`);
    // Of a font's files, one.
    expect(read('@font-face{src:url(a.eot);src:url("a.eot?#iefix") format("eot"),url(a.woff) format("woff"),url(a.woff2) format("woff2")}')).toBe(
      '@font-face{src:«»;src:«#iefix» format("eot"),«» format("woff"),«https://site.test/css/a.woff2» format("woff2")}',
    );
  });

  it("finds an address however it is spelled", () => {
    const evil = "«https://evil.test/x»";
    const spelled = [
      "url(https://evil.test/x)",
      "URL(https://evil.test/x)",
      "u\\72l(https://evil.test/x)",
      "\\75 \\72 \\6c (https://evil.test/x)",
      "\\000075rl(https://evil.test/x)",
      'url("https://evil.test/x")',
      "url(  https://evil.test/x  )",
      "url(https:\\2f\\2f evil.test/x)",
      'src("https://evil.test/x")',
      'image-set("https://evil.test/x" 1x)',
      '-webkit-image-set("https://evil.test/x" 1x)',
      'image("https://evil.test/x")',
      "url(//evil.test/x)",
    ];
    for (const value of spelled) {
      const out = read(`a{background:${value}}`);
      expect(out, value).toContain(evil);
      expect(out.replaceAll(evil, ""), value).not.toMatch(/evil/);
    }
    // A type isn't an address; a value from elsewhere could be one.
    expect(read('a{b:image-set("a.avif" type("image/avif"))}')).toContain('«https://site.test/css/a.avif» type("image/avif")');
    expect(read('a{--u:"https://evil.test/x";b:image-set(var(--u) 1x)}')).toContain("image-set(-om-unknown(--u) 1x)");
    expect(read("a{b:src(var(--u))}")).toContain("-om-unknown(");
    // A comment doesn't glue two names into one.
    expect(read("a{b:ur/**/l(https://evil.test/x)}")).toContain("ur/**/l(");
  });

  it("puts an import in its place, with its conditions, and only where one counts", () => {
    expect(read('@charset "utf-8";@import "a.css";@import url(b.css) layer(x) supports(display:grid) screen and (width>1px);p{}')).toBe(
      "«+https://site.test/css/a.css»«+https://site.test/css/b.css @layer x @supports (display:grid) @media screen and (width>1px)»p{}",
    );
    // Google's address has semicolons in it.
    expect(read("@import url(https://fonts.test/css2?family=A:wght@400;700&display=swap);p{}")).toBe("«+https://fonts.test/css2?family=A:wght@400;700&display=swap»p{}");
    expect(read('p{}@import "late.css";@media x{@import "inner.css"}q{}')).toBe("p{}@media x{}q{}");
    for (const spelled of ['@\\69mport "a.css";', '@IMPORT "a.css";', "@import/**/url(a.css);"]) expect(read(spelled)).toBe("«+https://site.test/css/a.css»");
    expect(read('@import "javascript:alert(1)";@import "data:text/css,a{}x";')).not.toMatch(/javascript/);
    expect(read('@namespace url(http://x.test/);@document url("http://x.test/"){a{b:c}}p{}')).toBe("p{}");
  });

  it("can't end the element it is in, nor a block of its own", () => {
    const attacks = [
      "</style><script>alert(1)</script>",
      'a{content:"</style><script>alert(1)</script>"}',
      "a{b:url(</style><script>alert(1)</script>)}",
      "a{b:url('</style><img src=x onerror=alert(1)>')}",
      "/*</style><script>alert(1)</script>*/",
      "<\\/style>",
      "a{}<!--</style>-->",
      "\\3c/style\\3e <script>",
      "a[x='</style>']{}",
      "@media </style> {}",
      "@import '</style>' </style>;",
    ];
    for (const css of attacks) {
      const out = readCss(css, BASE).map((p) => (typeof p === "string" ? p : "sheet" in p ? p.within.join("{") : "")).join("");
      expect(out, css).not.toMatch(/<[^ =]/);
    }
    expect(read("a{b:c")).toBe("a{b:c}");
    expect(read("a{b:(c[d")).toBe("a{b:(c[d])}");
    expect(read("}}a{b:c}})")).toBe("a{b:c}");
    expect(read('a{b:"c')).toBe('a{b:"c"}');
    expect(read('a{b:"c\n;d:e}')).toBe("a{b: ;d:e}");
    expect(read("a\\")).toBe("a");
  });

  it("gives links without an address the look of links", () => {
    expect(read("a:link{color:red}a:not(:any-link){}a::link{}")).toBe("a:is([data-om-href],[href]){color:red}a:not(:is([data-om-href],[href])){}a::link{}");
  });

  it("leaves out what names the app's own marks", () => {
    const out = read("html[data-om-looking] .lid{display:none}[DATA-OM-LOOKING]{a:b}[data\\-om-looking]{a:b}[d\\61ta-om-href]{a:b}a{--data-om:1;b:attr(data-om-href)}[data-theme=dark]{c:d}");
    expect(out).not.toMatch(/data-om-|data\\|\\61/i);
    expect(out).toContain("html[om-unknown] .lid{display:none}");
    expect(out).toContain("[data-theme=dark]{c:d}");
  });

  it("refuses rules inside each other that stand for more than a browser can try", () => {
    const deep = (inside: string, depth: number) => `.a{${inside.repeat(depth)}color:red${"}".repeat(depth + 1)}`;
    for (const css of [deep("& &{", 22), deep("& &{", 12), deep("& .a ~ .b{", 30), deep(":is(&,b) &{", 12), deep("&,&{", 22), deep(".b,.c{", 22), deep("& + &,& ~ &{", 14), `@media screen{${deep("@media print{& &{", 22)}`]) expect(() => read(css)).toThrow(CssTooTangled);
    const ordinary = "@layer x{@media screen{.a{&:hover{color:red}.b,.c{& > .d{color:red}@media print{color:blue}}}}}";
    expect(read(ordinary)).toBe(ordinary);
    expect(read("a{filter:blur(400px)}")).toBe("a{filter:-om-unknown(400px)}");
  });

  it("reads a large or broken sheet in a moment", () => {
    const parts = ["a{b:c}", "(", "{", "\\", "url(", '"', "@import ", "/*", "@font-face{", "-", "image-set(", "}", "url(a)", "a:link{}", ":link ", "a:", "&", "@media x{", "a,"];
    for (const part of parts) {
      const start = Date.now();
      try {
        read(part.repeat(1_000_000 / part.length));
      } catch (err) {
        expect(err).toBeInstanceOf(CssTooTangled);
      }
      expect(Date.now() - start, part).toBeLessThan(3000);
    }
  });
});
