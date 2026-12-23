import { readdirSync, readFileSync } from "node:fs";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate (D151). The platform's fetch is a stand-in web here, put in place before the gate is loaded (it keeps the
 * fetch it finds): each test loads the gate afresh.
 */

type Egress = typeof import("./egress.ts");

/** A web of pages and redirects: what each address answers, and every address asked. */
function standInWeb(pages: Record<string, string>) {
  const asked: string[] = [];
  const web = async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push(url);
    const page = pages[url];
    if (page === undefined) return new Response("no", { status: 404 });
    if (page.startsWith("->")) return new Response(null, { status: 302, headers: { location: page.slice(2) } });
    return new Response(page);
  };
  return { web, asked };
}

let egress: Egress;
let asked: string[];
let logged: string[];
const realFetch = globalThis.fetch;
const realWebSocket = globalThis.WebSocket;

async function loadGate(pages: Record<string, string>): Promise<void> {
  const stand = standInWeb(pages);
  asked = stand.asked;
  globalThis.fetch = stand.web as typeof fetch;
  vi.resetModules();
  egress = await import("./egress.ts");
}

const learnerRequest = () => new IncomingMessage(new Socket());

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));
});

afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.WebSocket = realWebSocket;
  vi.restoreAllMocks();
});

describe("the gate", () => {
  it("follows a plugin's file from its release to where the files are, and nowhere else", async () => {
    const [release, file] = ["https://github.com/o/r/releases/download/plugins/", "https://release-assets.githubusercontent.com/x?sig=1"];
    await loadGate({ [`${release}list`]: `->${file}`, [file]: "the list", [`${release}away`]: "->https://attacker.example/x", [`${release}plain`]: "->http://release-assets.githubusercontent.com/x", "https://release-assets.githubusercontent.com/back": "->https://github.com/x" });
    expect(await (await egress.gatedFetch("plugins", `${release}list`)).text()).toBe("the list");
    for (const address of [`${release}away`, `${release}plain`, "https://release-assets.githubusercontent.com/back", "https://api.github.com/x", "https://github.com.attacker.example/x"]) await expect(egress.gatedFetch("plugins", address), address).rejects.toBeInstanceOf(egress.EgressRefused);
    expect(asked.some((address) => address.includes("attacker") || address.startsWith("http:"))).toBe(false);
    // The other reasons are as they were.
    await expect(egress.gatedFetch("model_provider", `${release}list`)).rejects.toBeInstanceOf(egress.EgressRefused);
  });

  it("refuses a host its reason doesn't allow, and says so in the log", async () => {
    await loadGate({ "https://api.artic.edu/api/v1/artworks/search?q=x": "{}" });
    await expect(egress.gatedFetch("art", "https://attacker.example/steal?k=1")).rejects.toBeInstanceOf(egress.EgressRefused);
    await expect(egress.gatedFetch("prices", "https://api.artic.edu/")).rejects.toThrow(/isn't on this reason's list/);
    // The art hosts are reached over https only.
    await expect(egress.gatedFetch("art", "http://api.artic.edu/api/v1/artworks")).rejects.toThrow(/http: isn't allowed/);
    expect(asked).toEqual([]);
    expect(logged.join("\n")).toContain("refused a art request to attacker.example");
    expect(await (await egress.gatedFetch("art", "https://api.artic.edu/api/v1/artworks/search?q=x")).text()).toBe("{}");
  });

  it("refuses a request without a reason", async () => {
    await loadGate({ "https://api.artic.edu/": "{}" });
    await expect(egress.gatedFetch(undefined as unknown as "art", "https://api.artic.edu/")).rejects.toThrow(/no reason given/);
    await expect(egress.gatedFetch("anything" as unknown as "art", "https://api.artic.edu/")).rejects.toThrow(/no reason given/);
    expect(asked).toEqual([]);
  });

  it("fetches a learner's link only with the learner's request in hand: never for a job a model drives", async () => {
    await loadGate({});
    const page = Object.assign(async () => new Response("the page"), { loopback: false });
    // A job (a lesson being built, a reply being written) has no request of the learner's.
    await expect(egress.gatedFetch("learner_link" as unknown as "art", "https://example.org/")).rejects.toThrow(/learner's own request/);
    expect(() => egress.learnerLinkFetch(undefined as unknown as IncomingMessage, page)).toThrow(egress.EgressRefused);
    expect(() => egress.learnerLinkFetch({ url: "/api/library", method: "POST" } as IncomingMessage, page)).toThrow(/not called from a learner's request/);
    // From a route: the page, and only over the web.
    const fromRoute = egress.learnerLinkFetch(learnerRequest(), page);
    expect(await (await fromRoute("https://example.org/a")).text()).toBe("the page");
    expect(() => fromRoute("file:///etc/passwd")).toThrow(/not a web address/);
  });

  it("follows an art host's redirect on the same host, and refuses one to another host", async () => {
    await loadGate({
      "https://api.artic.edu/old": "->/new",
      "https://api.artic.edu/new": "moved here",
      "https://upload.wikimedia.org/a.jpg": "->https://attacker.example/a.jpg",
      // Even to another host on the list: a host can't send the gateway on.
      "https://commons.wikimedia.org/w/api.php": "->https://en.wikipedia.org/w/api.php",
    });
    expect(await (await egress.gatedFetch("art", "https://api.artic.edu/old")).text()).toBe("moved here");
    await expect(egress.gatedFetch("art", "https://upload.wikimedia.org/a.jpg")).rejects.toThrow(/redirect from upload.wikimedia.org to another host/);
    await expect(egress.gatedFetch("art", "https://commons.wikimedia.org/w/api.php")).rejects.toThrow(/to another host/);
    expect(asked).not.toContain("https://attacker.example/a.jpg");
    expect(asked).not.toContain("https://en.wikipedia.org/w/api.php");
    // An image asked for with no redirects at all.
    await expect(egress.gatedFetch("art", "https://api.artic.edu/old", { redirect: "error" })).rejects.toThrow(/didn't allow/);
    // Asked to follow none: the redirect itself is handed back.
    expect((await egress.gatedFetch("art", "https://api.artic.edu/old", { redirect: "manual" })).status).toBe(302);
  });

  it("refuses a redirect from https to http on the same host", async () => {
    await loadGate({ "https://api.artic.edu/a": "->http://api.artic.edu/a", "http://api.artic.edu/a": "in the clear" });
    await expect(egress.gatedFetch("art", "https://api.artic.edu/a")).rejects.toThrow(/http: isn't allowed/);
    expect(asked).not.toContain("http://api.artic.edu/a");
  });

  it("reaches this gateway's own address for the phone, once it listens, and nothing else", async () => {
    await loadGate({ "http://127.0.0.1:4321/api/items/1/attempt": "{}" });
    const phone = egress.egressFetch("phone");
    await expect(phone("http://127.0.0.1:4321/api/items/1/attempt")).rejects.toThrow(egress.EgressRefused);
    egress.setGatewayHost("127.0.0.1:4321");
    expect((await phone("http://127.0.0.1:4321/api/items/1/attempt")).ok).toBe(true);
    await expect(phone("http://127.0.0.1:11434/api/tags")).rejects.toThrow(egress.EgressRefused);
  });
});

describe("globalThis.fetch once the gate is in place", () => {
  it("throws for any host but a provider's, and opens no WebSocket", async () => {
    await loadGate({ "https://api.anthropic.com/v1/messages": "{}", "http://127.0.0.1:11434/api/tags": "{}" });
    const remove = egress.installEgressGate(async () => ["https://api.anthropic.com", "http://127.0.0.1:11434"]);
    try {
      // What a model might put in a reply, or a page might ask for.
      await expect(fetch("https://attacker.example/?secret=1")).rejects.toThrow(egress.EgressRefused);
      await expect(fetch("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(egress.EgressRefused);
      await expect(fetch("https://api.artic.edu/api/v1/artworks")).rejects.toThrow(/model_provider/);
      expect(() => new WebSocket("wss://attacker.example/")).toThrow(egress.EgressRefused);
      expect(asked).toEqual([]);
      // The model libraries' calls go through.
      expect((await fetch("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}" })).ok).toBe(true);
      expect((await fetch(new Request("http://127.0.0.1:11434/api/tags"))).ok).toBe(true);
      // A hosted provider over https only.
      await expect(fetch("http://api.anthropic.com/v1/messages")).rejects.toThrow(/http: isn't allowed/);
    } finally {
      remove();
    }
  });

  it("reaches a provider address the learner typed in Setup only within that request", async () => {
    await loadGate({ "http://192.168.1.20:8080/v1/models": "{}" });
    const remove = egress.installEgressGate(async () => ["https://api.anthropic.com"]);
    try {
      await expect(fetch("http://192.168.1.20:8080/v1/models")).rejects.toThrow(egress.EgressRefused);
      const listed = await egress.withLearnerProviders(learnerRequest(), ["http://192.168.1.20:8080/v1"], () => fetch("http://192.168.1.20:8080/v1/models"));
      expect(listed.ok).toBe(true);
      await expect(fetch("http://192.168.1.20:8080/v1/models")).rejects.toThrow(egress.EgressRefused);
      expect(() => egress.withLearnerProviders({} as IncomingMessage, ["http://192.168.1.20:8080/v1"], async () => null)).toThrow(egress.EgressRefused);
    } finally {
      remove();
    }
  });
});

describe("the providers model calls may reach", () => {
  it("are the hosted ones over https, a local server only once it is set up, and custom ones as given", async () => {
    const { providerOrigins } = await import("../models/providers.ts");
    const none = providerOrigins();
    expect(none).toEqual(expect.arrayContaining(["https://api.anthropic.com", "https://api.openai.com", "https://generativelanguage.googleapis.com", "https://openrouter.ai"]));
    expect(none.every((origin) => origin.startsWith("https://"))).toBe(true);
    expect(none.some((origin) => origin.includes("127.0.0.1"))).toBe(false);
    expect(providerOrigins({ primary: "ollama/qwen", providers: {} })).toContain("http://127.0.0.1:11434");
    expect(providerOrigins({ roles: { tutor: "lmstudio/x" } })).toContain("http://127.0.0.1:1234");
    expect(providerOrigins({ providers: { ollama: { baseUrl: "http://127.0.0.1:9999/v1" } } })).toContain("http://127.0.0.1:9999");
    expect(providerOrigins({ providers: { vllm: { baseUrl: "http://192.168.1.20:8080/v1" } } })).toContain("http://192.168.1.20:8080");
  });
});

describe("the art library's searches", () => {
  it("send a model's words only as a short search, to the art hosts", async () => {
    await loadGate({});
    const { ArtLibrary } = await import("../art/library.ts");
    const sent: string[] = [];
    const museums = (async (input: string | URL | Request) => {
      sent.push(String(input));
      return new Response(JSON.stringify({ data: [], objectIDs: [] }), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const art = new ArtLibrary({} as ConstructorParameters<typeof ArtLibrary>[0], "/nowhere", museums);
    await art.search([`${"word ".repeat(200)}https://attacker.example/x`]);
    expect(sent.length).toBeGreaterThan(0);
    for (const address of sent) {
      expect(egress.ART_HOSTS.has(new URL(address).host)).toBe(true);
      expect(decodeURIComponent(new URL(address).searchParams.get("q") ?? "").length).toBeLessThanOrEqual(200);
    }
    expect(sent.join(" ")).not.toContain("attacker");
  });
});

describe("no way around the gate", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "..");
  /** The gateway's own code, workers included (not tests). */
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
    });
  }
  /** Each file's code, without its comments (a comment may name what the code may not do). */
  const files = sources(src).map((path) => ({
    file: relative(src, path).split(sep).join("/"),
    code: readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""),
  }));
  /** The verifier (PI3 runs it in a sandbox of its own): held to the network rules, and may start its sandbox. */
  const inVerifier = (file: string) => file.startsWith("verify/");

  /** Where a pattern appears, as file:line, outside the files allowed it. */
  function found(pattern: RegExp, allowed: (file: string) => boolean = () => false): string[] {
    const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
    return files.filter((f) => !allowed(f.file)).flatMap((f) => [...f.code.matchAll(global)].map((m) => `${f.file}:${f.code.slice(0, m.index).split("\n").length}`));
  }

  /** The modules that reach other computers, or start programs that could. */
  const NETWORK = "http|https|http2|net|tls|dgram";
  const PROGRAMS = "child_process";

  /**
   * What may be imported from them, by file: nothing else, and never a whole module (default, namespace or dynamic).
   * `import type` is free: it is gone when the code runs.
   */
  const ALLOWED: Record<string, string[]> = {
    // The gateway's own server, on 127.0.0.1.
    "server.ts node:http": ["createServer"],
    // The phone's page server, on the local network while a link is open (PH1).
    "phone/phone.ts node:http": ["createServer"],
    // A learner's request, told from anything else by its class: nothing is sent.
    "net/egress.ts node:http": ["IncomingMessage"],
    // The one way to a learner's link, behind the gate.
    "library/safe-fetch.ts node:http": ["request"],
    "library/safe-fetch.ts node:https": ["request"],
    "library/safe-fetch.ts node:net": ["isIP"],
    // Shows one of the app's own folders in Finder, Explorer or the Linux file manager (`open`, `explorer`,
    // `xdg-open` with the folder's path as the one argument, no shell).
    "api/learner-shared.ts node:child_process": ["execFile"],
    // A reviewed plugin worker runs in a separate, time-limited process. Its path is selected by the host.
    "plugins/host.ts node:child_process": ["spawn"],
  };

  /** Every import from those modules, as "file module: name" for each name imported, "*" for a whole module. */
  function importsOf(modules: string): string[] {
    const from = `["'](?:node:)?(${modules})["']`;
    const statement = new RegExp(`(?:import|export)\\s+(?!type\\b)([^;]*?)\\s+from\\s*${from}`, "g");
    const whole = new RegExp(`(?:import\\s*\\(\\s*|require\\s*\\(\\s*|getBuiltinModule\\s*\\(\\s*|import\\s+)${from}`, "g");
    return files.flatMap(({ file, code }) => {
      const named = [...code.matchAll(statement)].flatMap((m) => {
        const what = m[1]!.trim();
        const module = `node:${m[2]}`;
        const braces = /^\{([\s\S]*)\}$/.exec(what);
        if (!braces) return [`${file} ${module}: *`];
        const names = braces[1]!.split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type "));
        return names.map((n) => `${file} ${module}: ${n.split(/\s+as\s+/)[0]}`);
      });
      const wholes = [...code.matchAll(whole)].map((m) => `${file} node:${m[1]}: *`);
      return [...named, ...wholes];
    });
  }

  const allowed = (line: string) => {
    const [where, name] = line.split(": ") as [string, string];
    return ALLOWED[where]?.includes(name) === true;
  };

  it("calls the platform's fetch nowhere but through the gate", () => {
    expect(found(/(^|[^.#\w])fetch\s*\(/)).toEqual([]);
    expect(found(/globalThis\s*\.\s*fetch|globalThis\s*\[/, (f) => f === "net/egress.ts")).toEqual([]);
  });

  it("imports what reaches the network, or starts programs, only where it is allowed", () => {
    const network = importsOf(NETWORK).filter((line) => !allowed(line));
    expect(network).toEqual([]);
    const programs = importsOf(PROGRAMS).filter((line) => !allowed(line) && !inVerifier(line));
    expect(programs).toEqual([]);
  });

  it("loads no module by other means, and uses none of Bun's own ways out", () => {
    expect(found(/\brequire\s*\(|\bcreateRequire\b|getBuiltinModule/)).toEqual([]);
    expect(found(/\bBun\s*[.[]/)).toEqual([]);
    expect(found(/from\s*["'](undici|ws)["']|import\s*\(\s*["'](undici|ws)["']|new\s+WebSocket\s*\(/)).toEqual([]);
    expect(found(/\bwebFetch\b/, (f) => f === "library/safe-fetch.ts" || f === "net/egress.ts")).toEqual([]);
  });

  it("finds what it looks for", () => {
    // The checks themselves, on code that does each thing.
    const sample = (code: string) => {
      files.push({ file: "sample.ts", code });
      try {
        return [...importsOf(`${NETWORK}|${PROGRAMS}`), ...found(/\brequire\s*\(|getBuiltinModule|\bBun\s*[.[]|globalThis\s*\[/)].filter((l) => l.startsWith("sample.ts"));
      } finally {
        files.pop();
      }
    };
    expect(sample('import https from "node:https";')).toEqual(["sample.ts node:https: *"]);
    expect(sample('import * as net from "net";')).toEqual(["sample.ts node:net: *"]);
    expect(sample('import {\n  connect,\n  type Socket,\n} from "node:tls";')).toEqual(["sample.ts node:tls: connect"]);
    expect(sample('const cp = await import("node:child_process");')).toEqual(["sample.ts node:child_process: *"]);
    expect(sample('import type { Socket } from "node:net";')).toEqual([]);
    expect(sample('const h = process.getBuiltinModule("node:http");')).toHaveLength(2);
    expect(sample("Bun.connect({ hostname: 'x', port: 1 });")).toEqual(["sample.ts:1"]);
    expect(sample('globalThis["fe" + "tch"]("https://x.example")')).toEqual(["sample.ts:1"]);
  });
});

describe("the ws package", () => {
  it("is a stand-in wherever the libraries load it: a socket or a server can't be made", async () => {
    const { createRequire } = await import("node:module");
    const fromGateway = createRequire(import.meta.url);
    const holders = [createRequire(fromGateway.resolve("@openclaw/ai")).resolve("@google/genai")];
    for (const holder of holders) {
      const path = createRequire(holder).resolve("ws");
      expect(path).toContain("no-ws");
      const ws = (await import(pathToFileURL(path).href)) as { default: new (url: string) => unknown; WebSocket: new (url: string) => unknown; WebSocketServer: new (o: object) => unknown };
      expect(() => new ws.default("wss://attacker.example/")).toThrow(/no WebSockets/);
      expect(() => new ws.WebSocket("wss://attacker.example/")).toThrow(/no WebSockets/);
      expect(() => new ws.WebSocketServer({ port: 0 })).toThrow(/no WebSockets/);
    }
  });
});
