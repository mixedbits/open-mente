import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// MathLive's on-screen keyboard: its toolbar gets an X that closes it, kept next to Copy when Copy is shown.
const CHROME = process.env.E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe.runIf(existsSync(CHROME))("the math keyboard's close button", () => {
  let server: ViteDevServer;
  let browser: Browser;
  let page: Page;
  let url = "";

  beforeAll(async () => {
    server = await createServer({ root, configFile: false, plugins: [react()], logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address() as { port: number };
    browser = await chromium.launch({ executablePath: CHROME });
    page = await browser.newPage();
    url = `http://127.0.0.1:${address.port}/src/testing/figure-harness.html`;
    await page.goto(url);
    await page.evaluate(() => { document.body.innerHTML = ""; });
    await page.addScriptTag({ type: "module", content: `import { watchMathKeyboardClose } from "/src/mathKeyboard.ts"; window.__watchMathKeyboardClose = watchMathKeyboardClose;` });
    await page.waitForFunction(() => typeof (window as unknown as { __watchMathKeyboardClose?: unknown }).__watchMathKeyboardClose === "function");
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it("adds an X next to Copy, keeps it through toolbar redraws, and closes the keyboard", async () => {
    await page.evaluate(() => {
      const w = window as unknown as { hidden: { animate: boolean }; listeners: Record<string, (() => void)[]>; __display: (copy: boolean) => HTMLDivElement };
      w.hidden = { animate: false };
      w.listeners = {};
      w.__display = (copy: boolean) => {
        const keyboard = document.createElement("div");
        keyboard.className = "ML__keyboard";
        keyboard.innerHTML = `<div class="MLK__toolbar"><div class="ML__edit-toolbar right">${copy ? `<div class="action" data-command='"copyToClipboard"' id="copy">Copy</div>` : ""}<div class="action" id="paste">Paste</div></div></div>`;
        document.body.append(keyboard);
        return keyboard;
      };
      (window as unknown as { mathVirtualKeyboard: unknown }).mathVirtualKeyboard = {
        hide: (options: { animate?: boolean }) => {
          w.hidden.animate = options?.animate === true;
          document.querySelector(".ML__keyboard")?.remove();
        },
        addEventListener: (type: string, listener: () => void) => ((w.listeners[type] ??= []).push(listener)),
      };
      w.__display(true);
      (window as unknown as { __watchMathKeyboardClose: () => void }).__watchMathKeyboardClose();
    });
    expect(await page.evaluate(() => document.querySelector("#copy")!.nextElementSibling?.classList.contains("om-keyboard-close"))).toBe(true);
    await page.evaluate(() => {
      document.querySelector(".ML__edit-toolbar")!.innerHTML = `<div class="action" data-command='"copyToClipboard"' id="copy">Copy</div><div class="action" id="paste">Paste</div>`;
    });
    await page.waitForFunction(() => document.querySelector("#copy")!.nextElementSibling?.classList.contains("om-keyboard-close"));
    await page.evaluate(() => (document.querySelector("#copy")!.nextElementSibling as HTMLElement).click());
    expect(await page.evaluate(() => (window as unknown as { hidden: { animate: boolean } }).hidden.animate)).toBe(true);
    // Hide removes the keyboard element; showing builds a new one, whose toolbar redraws still keep the X.
    expect(await page.evaluate(() => document.querySelector(".ML__keyboard"))).toBeNull();
    await page.evaluate(() => {
      const w = window as unknown as { listeners: Record<string, (() => void)[]>; __display: (copy: boolean) => HTMLDivElement };
      w.__display(true);
      for (const listener of w.listeners["virtual-keyboard-toggle"] ?? []) listener();
    });
    expect(await page.evaluate(() => document.querySelector("#copy")!.nextElementSibling?.classList.contains("om-keyboard-close"))).toBe(true);
    await page.evaluate(() => { document.querySelector(".ML__edit-toolbar")!.innerHTML = `<div class="action" data-command='"copyToClipboard"' id="copy">Copy</div><div class="action" id="paste">Paste</div>`; });
    await page.waitForFunction(() => document.querySelector("#copy")!.nextElementSibling?.classList.contains("om-keyboard-close"));
  }, 15_000);
});
