/**
 * Tests of `mount` in a real browser (`node scripts/mount-test.ts`): the player needs the DOM, the Web Animations
 * API and a pointer, none of which the unit tests have. Exits with 1 when a check fails. Not part of the package:
 * it needs the Chromium that Playwright installed (found under the real HOME) and the repository's bundler.
 */
import { readdirSync, readFileSync } from "node:fs";
import { type Browser, chromium, type Page } from "playwright-core";
import { renderFigure } from "../src/index.ts";
import { mountScript, runtimeScript } from "./motion-runtime.ts";

const EXAMPLES = new URL("../examples/", import.meta.url).pathname;
const WIDTH = 680;

function example(name: string): string {
  return readFileSync(EXAMPLES + name, "utf8");
}

function drawn(text: string, options: Parameters<typeof renderFigure>[1] = {}) {
  const result = renderFigure(text, { maxWidth: WIDTH, ...options });
  if (!result.ok) throw new Error(result.errors.join(" | "));
  return result;
}

interface PagePlayer {
  step: number;
  steps: number;
  next(): void;
  back(): void;
  replay(): void;
  go(step: number): void;
  turnTo(azimuth: number, elevation: number): void;
  destroy(): void;
}

declare global {
  interface Window {
    FiguresMount: { mount(element: Element, figure: unknown, options?: object): PagePlayer | undefined };
    player: PagePlayer | undefined;
    pwned: boolean | undefined;
    seen: string[];
  }
}

class Failed extends Error {}

function check(holds: boolean, what: string): void {
  if (!holds) throw new Failed(what);
}

function same<T>(actual: T, expected: T, what: string): void {
  const short = (value: unknown): string => {
    const text = JSON.stringify(value) ?? "undefined";
    return text.length > 200 ? `${text.slice(0, 200)}… (${text.length} characters)` : text;
  };
  check(JSON.stringify(actual) === JSON.stringify(expected), `${what}: expected ${short(expected)}, got ${short(actual)}`);
}

/** A page with one script loaded and an empty `#host`, as wide as a lesson's card. */
async function open(browser: Browser, script: string, reducedMotion: boolean = false): Promise<Page> {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.setViewportSize({ width: WIDTH + 40, height: 900 });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setContent(`<!doctype html><body style="margin:20px"><div id="host" style="width:${WIDTH}px"></div><script>${script}</script></body>`);
  return page;
}

/** Mounts `figure` into `#host` as `window.player`; says whether a player came back. */
async function mountIn(page: Page, figure: unknown, options: object = { autoplay: false }): Promise<boolean> {
  return page.evaluate(
    ([given, how]) => {
      window.player = window.FiguresMount.mount(document.getElementById("host")!, given, how as object);
      return window.player !== undefined;
    },
    [figure, options] as const,
  );
}

function stepOf(page: Page): Promise<number> {
  return page.evaluate(() => window.player!.step);
}

function countOf(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector("#host span")?.textContent ?? "");
}

function captionOf(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector("#host p")?.textContent ?? "");
}

/** The picture as markup, to tell one drawing of a 3D figure from another. */
function pictureOf(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector("#host svg")?.innerHTML ?? "");
}

/** How opaque what a key names is shown, as the style the player set (an empty style is fully there). */
function opacityOf(page: Page, key: string): Promise<string> {
  return page.evaluate((k) => (document.querySelector(`#host [data-k="${k}"]`) as SVGElement | null)?.style.opacity ?? "missing", key);
}

async function drag(page: Page, dx: number, dy: number): Promise<void> {
  const box = (await page.locator("#host svg").boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
  // A turn is drawn on the next frame.
  await page.waitForTimeout(80);
}

const request = drawn(example("motion/1-request.json"));
const ramp = example("motion/8-block-on-a-ramp.json");
const methane = example("solid-08-methane.json");

type Test = { name: string; run: (browser: Browser, scripts: { player: string; mount: string }) => Promise<void> };

const TESTS: Test[] = [
  {
    name: "steps advance: next, back, go and replay, with the caption and the count",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      check(await mountIn(page, { svg: request.svg, timeline: request.timeline }), "a result mounts");
      const steps = request.timeline!.steps;
      same(await stepOf(page), 0, "starts before the first step");
      same(await countOf(page), `0 / ${steps.length}`, "the count before the first step");
      await page.evaluate(() => window.player!.next());
      same(await stepOf(page), 1, "next plays the first step");
      same(await captionOf(page), steps[0]!.c, "the caption is the step's");
      check((await page.evaluate(() => document.getAnimations().length)) > 0, "the step is animated");
      await page.evaluate(() => window.player!.next());
      await page.evaluate(() => window.player!.back());
      same(await stepOf(page), 1, "back goes one step back");
      same(await page.evaluate(() => document.getAnimations().length), 0, "back shows the step without motion");
      await page.evaluate((last) => window.player!.go(last + 5), steps.length);
      same(await stepOf(page), steps.length, "go past the end stops at the last step");
      await page.evaluate(() => window.player!.next());
      same(await stepOf(page), steps.length, "next at the end stays there");
      await page.evaluate(() => window.player!.replay());
      same(await stepOf(page), 1, "replay starts again from the first step");
      await page.evaluate(() => window.player!.destroy());
      same(await page.evaluate(() => document.getElementById("host")!.childElementCount), 0, "destroy takes the figure out");
    },
  },
  {
    name: "the still and the played figure end the same: every step's state matches its still",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      await mountIn(page, { svg: request.svg, timeline: request.timeline });
      for (let step = 0; step <= request.timeline!.steps.length; step++) {
        const still = drawn(example("motion/1-request.json"), { step }).svg;
        const hiddenInStill = [...still.matchAll(/<g data-k="([a-z0-9~]+)" display="none"/g)].map((match) => match[1]!).sort();
        await page.evaluate((to) => window.player!.go(to), step);
        const hiddenInPage = await page.evaluate(() => {
          const keys = new Set<string>();
          for (const one of document.querySelectorAll<SVGElement>("#host g[data-k]")) if (one.style.opacity === "0") keys.add(one.getAttribute("data-k")!);
          return [...keys].sort();
        });
        same(hiddenInPage, [...new Set(hiddenInStill)], `what is hidden at step ${step}`);
      }
    },
  },
  {
    name: "the buttons: Back, Next and Replay",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      await mountIn(page, { svg: request.svg });
      const button = (label: string) => page.locator("#host button", { hasText: label });
      check(await button("Back").isDisabled(), "Back is disabled before the first step");
      await button("Next").click();
      await button("Next").click();
      same(await stepOf(page), 2, "Next twice");
      await button("Back").click();
      same(await stepOf(page), 1, "Back once");
      await button("Replay").click();
      same(await stepOf(page), 1, "Replay plays the first step");
      await page.evaluate((last) => window.player!.go(last), request.timeline!.steps.length);
      check(await button("Next").isDisabled(), "Next is disabled at the last step");
    },
  },
  {
    name: "the keyboard: arrows step, Home replays",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      await mountIn(page, { svg: request.svg });
      await page.locator("#host > div").focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      same(await stepOf(page), 2, "ArrowRight twice");
      await page.keyboard.press("ArrowLeft");
      same(await stepOf(page), 1, "ArrowLeft once");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Home");
      same(await stepOf(page), 1, "Home replays from the first step");
    },
  },
  {
    name: "plays on its own once on screen, and a step taken by hand ends that",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      const quick = { ...request.timeline!, steps: request.timeline!.steps.map((step) => ({ ...step, c: "", d: 10 })) };
      await mountIn(page, { svg: request.svg, timeline: quick }, {});
      await page.waitForFunction(() => window.player!.step >= 1, undefined, { timeout: 3000 });
      await page.evaluate(() => window.player!.go(1));
      await page.waitForTimeout(1500);
      same(await stepOf(page), 1, "after a step by hand nothing plays by itself");
    },
  },
  {
    name: "reduced motion: opens on the first step, steps by hand, animates nothing",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player, true);
      await mountIn(page, { svg: request.svg }, {});
      same(await stepOf(page), 1, "opens on the first step");
      await page.waitForTimeout(1300);
      same(await stepOf(page), 1, "does not play by itself");
      await page.evaluate(() => window.player!.next());
      same(await stepOf(page), 2, "steps by hand");
      same(await page.evaluate(() => document.getAnimations().length), 0, "nothing is animated");
    },
  },
  {
    name: "refuses an SVG with a script, a foreignObject or an event handler, and markup that is not XML",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      const svg = request.svg;
      const hostile = [
        svg.replace("</svg>", "<script>window.pwned = true</script></svg>"),
        svg.replace("</svg>", '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="window.pwned = true"/></body></foreignObject></svg>'),
        svg.replace("<svg ", '<svg onload="window.pwned = true" '),
        svg.replace("</svg>", '<g><rect width="9" height="9" onclick="window.pwned = true"/></g></svg>'),
        svg.replace("</svg>", '<g ONMOUSEOVER="window.pwned = true"/></svg>'),
        // Not XML: an attribute twice, a tag never closed, a bare ampersand.
        svg.replace("<svg ", '<svg width="1" '),
        svg.replace("</svg>", "<g></svg>"),
        svg.replace("</svg>", "<text>a & b</text></svg>"),
        "<div>not a figure</div>",
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><script>window.pwned = true</script></body></html>',
        "",
      ];
      for (const [index, text] of hostile.entries()) {
        await page.evaluate(() => {
          document.getElementById("host")!.innerHTML = "<i>kept</i>";
        });
        check(!(await mountIn(page, { svg: text })), `hostile SVG ${index} is refused`);
        check(!(await mountIn(page, text)), `hostile SVG ${index} is refused as text too`);
        same(await page.evaluate(() => document.getElementById("host")!.innerHTML), "<i>kept</i>", `hostile SVG ${index} leaves the element alone`);
      }
      await page.waitForTimeout(50);
      check((await page.evaluate(() => window.pwned)) === undefined, "nothing in a refused SVG ran");
    },
  },
  {
    name: "mounts nothing but what the engine writes: no other element, attribute, namespace or reference",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      await page.evaluate(() => {
        const app = document.createElement("div");
        app.id = "app";
        app.textContent = "the app";
        document.body.prepend(app);
      });
      const S = 'xmlns="http://www.w3.org/2000/svg"';
      const H = 'xmlns:h="http://www.w3.org/1999/xhtml"';
      const box = '<rect width="100" height="50" fill="red"/>';
      const hostile: Record<string, string> = {
        "a meta refresh": `<svg ${S} ${H} width="100" height="50"><h:meta http-equiv="refresh" content="0;url=https://evil.example/refresh"/></svg>`,
        "an iframe": `<svg ${S} ${H} width="100" height="50"><h:iframe src="https://evil.example/frame"/></svg>`,
        "an iframe with srcdoc": `<svg ${S} ${H} width="100" height="50"><h:iframe srcdoc="&lt;script&gt;parent.pwned=1&lt;/script&gt;"/></svg>`,
        "a style that hides the app": `<svg ${S} width="100" height="50"><style>#app{display:none}</style></svg>`,
        "a style that imports": `<svg ${S} width="100" height="50"><style>@import url(https://evil.example/s.css);</style></svg>`,
        "a form that takes a name of document": `<svg ${S} ${H} width="100" height="50"><h:img name="createElement"/><h:form name="querySelector"/></svg>`,
        "a link out": `<svg ${S} width="100" height="50"><a href="https://evil.example/nav">${box}</a></svg>`,
        "a javascript: link": `<svg ${S} width="100" height="50"><a href="javascript:window.pwned=1">${box}</a></svg>`,
        "a set that writes a link": `<svg ${S} width="100" height="50"><a href="#"><set attributeName="href" to="javascript:window.pwned=1"/>${box}</a></svg>`,
        "an image from elsewhere": `<svg ${S} width="100" height="50"><image href="https://evil.example/img.png" width="10" height="10"/></svg>`,
        "a use of another document": `<svg ${S} width="100" height="50"><use href="https://evil.example/u.svg#a"/></svg>`,
        "a fill from elsewhere": `<svg ${S} width="100" height="50"><rect width="9" height="9" fill="url(https://evil.example/p.svg#a)"/></svg>`,
        "a base": `<svg ${S} ${H} width="100" height="50"><h:base href="https://evil.example/base/"/></svg>`,
        "an object": `<svg ${S} ${H} width="100" height="50"><h:object data="https://evil.example/obj"/></svg>`,
        "a script of another namespace": `<svg ${S} ${H} width="100" height="50"><h:script>window.pwned=1</h:script></svg>`,
        "an animate": `<svg ${S} width="100" height="50"><rect width="9" height="9"><animate attributeName="x" to="9"/></rect></svg>`,
        "a class": `<svg ${S} width="100" height="50"><rect class="app" width="9" height="9"/></svg>`,
        "a style on a shape": `<svg ${S} width="100" height="50"><rect style="position:fixed;inset:0" width="9" height="9"/></svg>`,
        "another style on the figure": `<svg ${S} width="100" height="50" style="position:fixed;inset:0"/>`,
        "an xlink reference": `<svg ${S} xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="50"><use xlink:href="#a"/></svg>`,
        "a document type with entities": `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><svg ${S} width="100" height="50"><text>&b;</text></svg>`,
        "a processing instruction": `<?xml-stylesheet href="https://evil.example/x.css"?><svg ${S} width="100" height="50"/>`,
        "a comment": `<svg ${S} width="100" height="50"><!-- x --></svg>`,
        "a CDATA section": `<svg ${S} width="100" height="50"><text><![CDATA[x]]></text></svg>`,
        "text outside text": `<svg ${S} width="100" height="50">loose</svg>`,
        "an element of no namespace": `<svg ${S} width="100" height="50"><rect xmlns="" width="9" height="9"/></svg>`,
        "a figure of another namespace": '<svg width="100" height="50"/>',
      };
      const requests: string[] = [];
      page.on("request", (made) => {
        if (!made.url().startsWith("data:") && !made.url().startsWith("about:")) requests.push(made.url());
      });
      const before = page.url();
      for (const [name, svg] of Object.entries(hostile)) {
        await page.evaluate(() => {
          document.getElementById("host")!.innerHTML = "<i>kept</i>";
        });
        check(!(await mountIn(page, { svg })), `${name}: refused as a result`);
        check(!(await mountIn(page, svg)), `${name}: refused as text`);
        same(await page.evaluate(() => document.getElementById("host")!.innerHTML), "<i>kept</i>", `${name}: the element is left alone`);
      }
      await page.waitForTimeout(300);
      const state = await page.evaluate(() => ({
        pwned: window.pwned,
        shown: getComputedStyle(document.getElementById("app")!).display,
        create: typeof document.createElement,
        query: typeof document.querySelector,
      }));
      same(state, { pwned: undefined, shown: "block", create: "function", query: "function" }, "the page is as it was");
      same(page.url(), before, "the page went nowhere");
      same(requests, [], "nothing was asked of the network");
    },
  },
  {
    name: "mounts every figure the engine writes: each example, in both themes, as panels, at a step and turned",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      let mounted = 0;
      for (const folder of ["", "motion/", "live/", "live3d/"]) {
        for (const name of readdirSync(EXAMPLES + folder).sort()) {
          if (!name.endsWith(".json") && !name.endsWith(".txt")) continue;
          for (const options of [{}, { theme: "dark" as const, maxWidth: 380 }, { stepsAsPanels: true }, { step: 1 }]) {
            const result = renderFigure(example(folder + name), { maxWidth: WIDTH, ...options });
            if (!result.ok) throw new Error(`${folder}${name} was refused`);
            const svgs = [result.svg];
            if (result.frame !== undefined) svgs.push(result.frame(0.5, 40, 30, true), result.frame(1, 200, -20, false));
            for (const svg of svgs) {
              check(await mountIn(page, { svg }, { autoplay: false }), `${folder}${name} ${JSON.stringify(options)} mounts`);
              mounted += 1;
            }
          }
        }
      }
      check(mounted > 400, `${mounted} figures were mounted`);
    },
  },
  {
    name: "a figure taken out of the page stops by itself, and a tampered timeline is held to the engine's own sizes",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.mount);
      check(await mountIn(page, ramp, { maxWidth: WIDTH }), "a 3D figure with steps mounts and plays");
      await page.waitForTimeout(200);
      // Taken out by the page itself, with no call to destroy.
      await page.evaluate(() => {
        (window as unknown as { frames: number }).frames = 0;
        const real = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) => {
          (window as unknown as { frames: number }).frames += 1;
          return real(callback);
        };
        document.getElementById("host")!.replaceChildren();
      });
      await page.waitForTimeout(600);
      const soon = await page.evaluate(() => (window as unknown as { frames: number }).frames);
      await page.waitForTimeout(1200);
      const later = await page.evaluate(() => (window as unknown as { frames: number }).frames);
      check(soon <= 2, `at most a frame or two is asked for after it is gone (${soon})`);
      same(later, soon, "and none after that");

      const long = Array.from({ length: 5000 }, () => 1);
      const tampered = {
        init: Array.from({ length: 100_000 }, (_, k) => [`n${k}`, 0]),
        steps: [{ c: "x", d: 1e12, a: [[1, "n0", 1e12, 1e12, 0, 0, 0, ...long], [0, "n1", 9e15, 9e15, 0.5]] }],
      };
      const started = Date.now();
      check(await mountIn(page, { svg: request.svg, timeline: tampered }, { autoplay: false }), "a figure with a tampered timeline mounts");
      await page.evaluate(() => window.player!.next());
      check(Date.now() - started < 1500, "and is not slowed by it");
      const longest = await page.evaluate(() => Math.max(0, ...document.getAnimations().map((one) => Number(one.effect?.getComputedTiming().endTime ?? 0))));
      check(longest <= 40_000, `no motion outlasts the engine's longest (${longest} ms)`);
      same(await page.evaluate(() => document.querySelector<SVGElement>('#host [data-k="n0"]')?.style.transform ?? ""), "", "a POSE longer than the engine makes is not played");
    },
  },
  {
    name: "a hostile timeline changes nothing it should not and runs nothing",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      const attack = '"><img src=x onerror="window.pwned=true">';
      const junk = [null, 7, "x", [], [0], [0, attack, 0, 100, 0.5], [1, "n0", 0, 100, 0, attack, attack, attack, 1, 2, 3, 4], [1, "n0", 0, 100, 0, 0, 0, 1e400, Number.NaN, "url(javascript:1)", {}, []]];
      const timelines: unknown[] = [
        null,
        "steps",
        { steps: "all" },
        { steps: [null, 4, { a: "x" }, { c: { toString: null }, a: [null] }] },
        { ink: { text: "red;background:url(javascript:window.pwned=true)", muted: attack, line: attack }, init: [[attack, attack], ["n0", "x"], 5], steps: [{ c: attack, d: "soon", a: junk }] },
        { steps: [{ c: "<b>bold</b>", d: 1e9, a: [[2, "e0~m", 0, 100, attack], [3, "e0~b", -1e9, 1e9, attack, attack, 1e9], [4, attack, 0, 100], [5, attack, 0, 100, attack, 1e400], [99, "n0", 0, 100]] }] },
        // Far more steps and actions than the player reads; made in the page, being too much to send to it.
        "enormous",
      ];
      for (const [index, timeline] of timelines.entries()) {
        const mounted = await page.evaluate(
          ([svg, given]) => {
            let made: unknown = given;
            if (given === "enormous") made = { steps: Array.from({ length: 500 }, () => ({ c: "x", d: 1, a: Array.from({ length: 6000 }, () => [0, "n0", 0, 1, 0.5]) })) };
            window.player = window.FiguresMount.mount(document.getElementById("host")!, { svg, timeline: made }, { autoplay: false });
            return window.player !== undefined;
          },
          [request.svg, timeline] as const,
        );
        check(mounted, `timeline ${index} mounts`);
        const walked = await page.evaluate(() => {
          const player = window.player!;
          for (let k = 0; k < 45; k++) player.next();
          player.back();
          player.replay();
          player.go(Number.NaN);
          player.go(1e9);
          return player.steps;
        });
        check(walked <= 40, `timeline ${index} is cut to 40 steps (${walked})`);
        const page_ = await page.evaluate(() => ({
          images: document.querySelectorAll("img, script:not(:first-of-type), iframe").length,
          handlers: [...document.querySelectorAll("#host *")].filter((one) => [...one.attributes].some((attribute) => attribute.name.startsWith("on"))).length,
          styles: [...document.querySelectorAll<SVGElement>("#host svg [data-k]")].map((one) => one.getAttribute("style") ?? "").join(";"),
          bar: document.querySelector("#host div > div")?.getAttribute("style") ?? "",
        }));
        same(page_.images, 0, `timeline ${index} adds no element`);
        same(page_.handlers, 0, `timeline ${index} adds no handler`);
        check(!/url|javascript|expression|</i.test(page_.styles + page_.bar), `timeline ${index} writes only numbers into styles`);
      }
      // A caption is text: markup in one is shown, not read.
      await mountIn(page, { svg: request.svg, timeline: timelines[5] });
      await page.evaluate(() => window.player!.next());
      same(await captionOf(page), "<b>bold</b>", "a caption is set as text");
      await page.waitForTimeout(50);
      check((await page.evaluate(() => window.pwned)) === undefined, "nothing in a hostile timeline ran");
    },
  },
  {
    name: "a drag turns a solid; labels are placed afresh on release; arrows turn it and Home puts it back",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.mount);
      check(await mountIn(page, methane, { maxWidth: WIDTH }), "a 3D spec mounts");
      same(await page.evaluate(() => document.querySelectorAll("#host button").length), 0, "a figure without steps has no step controls");
      const label = await page.evaluate(() => document.querySelector("#host > div")!.getAttribute("aria-label") ?? "");
      check(label.includes("Drag") && label.includes("arrow keys"), "it says how to turn it");
      const first = await pictureOf(page);
      check(first.includes("<path"), "the solid is drawn");
      await drag(page, 120, -40);
      const turned = await pictureOf(page);
      check(turned !== first, "a drag redraws it from a new side");
      check(!/<script|<foreignObject|\son[a-z]+=/i.test(turned), "what is redrawn is inert");
      await page.mouse.move(300, 300);
      same(await pictureOf(page), turned, "moving the pointer without holding does nothing");
      await page.locator("#host > div").focus();
      await page.keyboard.press("ArrowLeft");
      await page.waitForTimeout(80);
      const keyed = await pictureOf(page);
      check(keyed !== turned, "an arrow key turns it");
      await page.keyboard.press("ArrowUp");
      await page.waitForTimeout(80);
      check((await pictureOf(page)) !== keyed, "up tilts it");
      await page.evaluate(() => window.player!.turnTo(28, 22));
      await page.waitForTimeout(80);
      const back = await pictureOf(page);
      await page.evaluate(() => window.player!.turnTo(Number.NaN, 1e9));
      await page.waitForTimeout(80);
      same(await pictureOf(page), back, "a turn that is not a number is ignored");
      await drag(page, -200, 60);
      await page.keyboard.press("Home");
      await page.waitForTimeout(80);
      same(await pictureOf(page), first, "Home puts it back");
    },
  },
  {
    name: "a 3D figure with steps: shows and hides, turns its camera, moves a solid, and can still be dragged",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.mount);
      const result = drawn(ramp);
      check(await mountIn(page, ramp, { autoplay: false, maxWidth: WIDTH }), "the stepped 3D spec mounts");
      same(await page.evaluate(() => window.player!.steps), 6, "it has its six steps");
      same(await opacityOf(page, "v0"), "0", "gravity is not there before its step");
      await page.evaluate(() => window.player!.go(4));
      same(await opacityOf(page, "v0"), "0.26", "gravity is dimmed while friction is in focus");
      same(await opacityOf(page, "v2"), "", "friction is there");
      const iso = await pictureOf(page);
      await page.evaluate(() => window.player!.next());
      await page.waitForTimeout(300);
      const midway = await pictureOf(page);
      check(midway !== iso, "the camera is on its way after a moment");
      await page.waitForTimeout(result.timeline!.steps[4]!.d + 200);
      const front = await pictureOf(page);
      check(front !== midway, "the camera has gone on to the front");
      same(await opacityOf(page, "v0"), "", "what was dimmed is back");
      await page.evaluate(() => window.player!.go(5));
      same(await pictureOf(page), front, "the step shown without motion is the same picture");
      await page.evaluate(() => window.player!.next());
      await page.waitForTimeout(result.timeline!.steps[5]!.d + 200);
      const slid = await pictureOf(page);
      same(await opacityOf(page, "v2"), "0", "friction is gone at the last step");
      await page.evaluate(() => window.player!.go(6));
      same(await pictureOf(page), slid, "the last step shown without motion is where the motion ended");
      await drag(page, 90, 20);
      const dragged = await pictureOf(page);
      check(dragged !== slid, "a drag still turns it");
      same(await opacityOf(page, "v2"), "0", "what the steps hid stays hidden in the redrawn picture");
      await page.evaluate(() => window.player!.back());
      check((await pictureOf(page)) !== dragged, "back goes to the step before");
      same(await stepOf(page), 5, "at step five");
      await page.keyboard.press("Shift+ArrowLeft");
      same(await stepOf(page), 5, "Shift with an arrow turns instead of stepping");
    },
  },
  {
    name: "a 3D figure given only as its SVG plays what it shows and hides, and is not turned",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      check(await mountIn(page, { svg: drawn(ramp).svg }), "the SVG mounts");
      const first = await pictureOf(page);
      await drag(page, 120, 30);
      same(await pictureOf(page), first, "without the engine a drag does nothing");
      await page.evaluate(() => window.player!.go(2));
      same(await opacityOf(page, "v0"), "", "gravity is there after its step");
      same(await opacityOf(page, "v1"), "0", "the normal force is not yet");
      await page.evaluate(() => window.player!.go(6));
      same(await stepOf(page), 6, "steps that move solids are stepped over");
    },
  },
  {
    name: "a link stays on both its ends part-way through a step, and where the step leaves them",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.player);
      /** How far the link's two ends are, in pixels, from the middles of the parts they are on, right now. */
      const gaps = (rod: string, from: string | undefined, to: string): Promise<number[]> => {
        return page.evaluate(
          ([rodKey, fromKey, toKey]) => {
            const middleOf = (key: string): { x: number; y: number } => {
              const box = document.querySelector(`#host [data-k="${key}"]`)!.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            };
            // The rod's own outline, before anything moves it, runs from its first end to its second: the middles
            // of its two round ends, carried to the screen by everything that now moves it.
            const outline = document.querySelector<SVGGraphicsElement>(`#host [data-k="${rodKey}"] use`)!;
            const box = outline.getBBox();
            const upright = box.height >= box.width;
            const inset = Math.min(box.width, box.height) / 2;
            const first = upright ? { x: box.x + box.width / 2, y: box.y + inset } : { x: box.x + inset, y: box.y + box.height / 2 };
            const second = upright ? { x: box.x + box.width / 2, y: box.y + box.height - inset } : { x: box.x + box.width - inset, y: box.y + box.height / 2 };
            const matrix = outline.getScreenCTM()!;
            const onScreen = (point: { x: number; y: number }): { x: number; y: number } => new DOMPoint(point.x, point.y).matrixTransform(matrix);
            const gap = (point: { x: number; y: number }, key: string): number => {
              const at = onScreen(point);
              const middle = middleOf(key);
              return Math.hypot(at.x - middle.x, at.y - middle.y);
            };
            // Which end of the box is which is not known here: the nearer one is taken for each part.
            const toGap = Math.min(gap(first, toKey as string), gap(second, toKey as string));
            if (fromKey === undefined) return [toGap];
            return [Math.min(gap(first, fromKey as string), gap(second, fromKey as string)), toGap];
          },
          [rod, from, to] as const,
        );
      };
      const holdAt = (part: number, duration: number): Promise<void> => {
        return page.evaluate((at) => {
          for (const animation of document.getAnimations()) {
            animation.pause();
            animation.currentTime = at;
          }
        }, duration * part);
      };
      // The pendulum: its string (the third part) from the pivot (the second) to the bob (the fourth).
      const pendulum = drawn(example("motion/9-pendulum.json"));
      await mountIn(page, { svg: pendulum.svg, timeline: pendulum.timeline });
      for (const [index, step] of pendulum.timeline!.steps.entries()) {
        await page.evaluate((to) => {
          window.player!.go(to);
          window.player!.next();
        }, index);
        for (const part of [0.25, 0.5, 0.75]) {
          if (step.d === 0) continue;
          await holdAt(part, step.d);
          for (const gap of await gaps("p2", "p1", "p3")) check(gap < 3, `the string is on the pivot and the bob ${part} of the way through step ${index + 1} (${gap.toFixed(1)} px off)`);
        }
        await page.evaluate((to) => window.player!.go(to), index + 1);
        for (const gap of await gaps("p2", "p1", "p3")) check(gap < 1.5, `the string is on both once step ${index + 1} has played (${gap.toFixed(1)} px off)`);
      }
      // The engine: its rod on the crank's pin as the crank turns, half-way through each stroke.
      const engine = drawn(example("motion/6-four-stroke.json"));
      const built = JSON.parse(example("motion/6-four-stroke.json")) as { parts: { id?: string }[] };
      check(built.parts[1]!.id === "crank" && built.parts[2]!.id === "pin", "the example's crank and pin are where this test looks for them");
      await mountIn(page, { svg: engine.svg, timeline: engine.timeline });
      const pinGap = (): Promise<number> => {
        return page.evaluate(() => {
          // The pin is the small dark disc fused to the crank: the last filled outline in the crank's group.
          const crank = document.querySelector("#host [data-k=\"p1\"]")!;
          const drawn = [...crank.querySelectorAll<SVGGraphicsElement>("use")].filter((one) => one.getBBox().width > 0);
          const area = (one: SVGGraphicsElement): number => one.getBBox().width * one.getBBox().height;
          const smallest = drawn.reduce((least, one) => (area(one) < area(least) ? one : least));
          const own = smallest.getBBox();
          const middle = new DOMPoint(own.x + own.width / 2, own.y + own.height / 2).matrixTransform(smallest.getScreenCTM()!);
          // The rod is the one link of the figure: the group inside the one that carries it.
          const outline = document.querySelector<SVGGraphicsElement>("#host [data-k$=\"~o\"] [data-k] use")!;
          const box = outline.getBBox();
          const upright = box.height >= box.width;
          const inset = Math.min(box.width, box.height) / 2;
          const ends = upright
            ? [new DOMPoint(box.x + box.width / 2, box.y + inset), new DOMPoint(box.x + box.width / 2, box.y + box.height - inset)]
            : [new DOMPoint(box.x + inset, box.y + box.height / 2), new DOMPoint(box.x + box.width - inset, box.y + box.height / 2)];
          const matrix = outline.getScreenCTM()!;
          return Math.min(...ends.map((end) => end.matrixTransform(matrix)).map((at) => Math.hypot(at.x - middle.x, at.y - middle.y)));
        });
      };
      for (const [index, step] of engine.timeline!.steps.entries()) {
        if (index === 0) continue;
        await page.evaluate((to) => {
          window.player!.go(to);
          window.player!.next();
        }, index);
        for (const part of [0.3, 0.5, 0.7]) {
          await holdAt(part, step.d);
          const gap = await pinGap();
          check(gap < 4, `the rod is on the crank's pin ${part} of the way through stroke ${index} (${gap.toFixed(1)} px off)`);
        }
      }
    },
  },
  {
    name: "mount takes a result or a spec, never SVG as text, and answers nothing for a spec that is refused",
    run: async (browser, scripts) => {
      const page = await open(browser, scripts.mount);
      check(await mountIn(page, example("motion/2-traffic-light.json")), "a spec as text");
      check(await mountIn(page, JSON.parse(example("motion/4-line-chart.json"))), "a spec as a value");
      check((await page.evaluate(() => window.player!.steps)) > 0, "its steps are there");
      check(!(await mountIn(page, request.svg)), "SVG as text is not mounted: text is always a spec");
      check(await mountIn(page, { svg: request.svg, timeline: request.timeline }), "a result");
      check(await mountIn(page, example("chart-bar.json")), "a figure without steps");
      same(await page.evaluate(() => document.querySelectorAll("#host button").length), 0, "which has no controls");
      check(!(await mountIn(page, "not a spec")), "text that is no spec");
      check(!(await mountIn(page, { type: "solid", solids: "none" })), "a spec that is refused");
      check(!(await mountIn(page, { svg: "<svg onload='window.pwned=true' xmlns='http://www.w3.org/2000/svg'/>" })), "a result whose SVG is hostile");
      check((await page.evaluate(() => window.pwned)) === undefined, "nothing ran");
    },
  },
];

const only = process.argv[2];
const scripts = { player: await runtimeScript(), mount: await mountScript() };
const browser = await chromium.launch();
let failed = 0;
for (const test of TESTS) {
  if (only !== undefined && !test.name.includes(only)) continue;
  try {
    await test.run(browser, scripts);
    console.log(`ok    ${test.name}`);
  } catch (error) {
    failed += 1;
    const reason = error instanceof Failed ? error.message : String((error as Error).stack ?? error);
    console.log(`FAIL  ${test.name}\n      ${reason}`);
  }
  for (const page of browser.contexts().flatMap((one) => one.pages())) await page.close();
}
await browser.close();
console.log(failed === 0 ? `\nall ${only === undefined ? TESTS.length : "selected"} browser tests passed` : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
