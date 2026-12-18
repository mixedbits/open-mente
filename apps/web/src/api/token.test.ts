import { describe, expect, it } from "vitest";
import { fetchWithToken, readToken, TOKEN_HEADER, withoutToken, withToken, type TokenPlace } from "./token.ts";

// The launch's token (D152).

/** A window at this address, with what its tab has kept. */
function place(address: string, kept: Record<string, string> = {}) {
  const url = new URL(address);
  const replaced: string[] = [];
  const at: TokenPlace = {
    location: { hash: url.hash, pathname: url.pathname, search: url.search },
    history: { state: { from: "router" }, replaceState: (_state, _unused, to) => void replaced.push(String(to)) },
    sessionStorage: { getItem: (key) => kept[key] ?? null, setItem: (key, value) => void (kept[key] = value) },
  };
  return { at, kept, replaced };
}

describe("reading the token from the address", () => {
  it("takes it from the fragment, keeps it for the tab and takes it out of the address", () => {
    const { at, kept, replaced } = place("http://127.0.0.1:51234/goals/x?tab=2#t=abc123");
    expect(readToken(at)).toBe("abc123");
    expect(Object.values(kept)).toEqual(["abc123"]);
    expect(replaced).toEqual(["/goals/x?tab=2"]);
  });

  it("uses the one kept when the address has none (a reload)", () => {
    const first = place("http://127.0.0.1:51234/#t=abc123");
    readToken(first.at);
    const { at, replaced } = place("http://127.0.0.1:51234/goals/x", first.kept);
    expect(readToken(at)).toBe("abc123");
    expect(replaced).toEqual([]);
  });

  it("a new one in the address replaces the one kept", () => {
    const first = place("http://127.0.0.1:51234/#t=old");
    readToken(first.at);
    expect(readToken(place("http://127.0.0.1:51234/#t=new", first.kept).at)).toBe("new");
  });

  it("has none when it was never given", () => {
    const { at, replaced } = place("http://127.0.0.1:51234/#section");
    expect(readToken(at)).toBeNull();
    expect(replaced).toEqual([]);
  });
});

describe("sending the token", () => {
  const origin = "http://127.0.0.1:51234";
  /** The headers each request was sent with. */
  function recorder() {
    const sent: { address: string; token: string | null; type: string | null }[] = [];
    const platform = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      sent.push({ address: input instanceof Request ? input.url : String(input), token: headers.get(TOKEN_HEADER), type: headers.get("content-type") });
      return new Response("{}");
    }) as typeof fetch;
    return { sent, fetch: fetchWithToken(platform, "abc123", origin) };
  }

  it("adds the header to every request to the gateway's API, keeping the request's own headers", async () => {
    const { sent, fetch } = recorder();
    await fetch("/api/goals");
    await fetch(`${origin}/api/goals`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await fetch(new URL("/api/usage", origin));
    await fetch(new Request(`${origin}/api/notes`, { headers: { "content-type": "application/json" } }));
    expect(sent.map((s) => s.token)).toEqual(["abc123", "abc123", "abc123", "abc123"]);
    expect(sent[1]!.type).toBe("application/json");
    expect(sent[3]!.type).toBe("application/json");
  });

  it("sends it nowhere else", async () => {
    const { sent, fetch } = recorder();
    await fetch("/assets/app.js");
    await fetch("http://127.0.0.1:11434/api/tags");
    await fetch("https://example.com/api/x");
    expect(sent.map((s) => s.token)).toEqual([null, null, null]);
  });
});

describe("an element's address", () => {
  it("has the token in it, for the gateway's API only", () => {
    expect(withToken("/api/figures/f1/image", "abc123")).toBe("/api/figures/f1/image?t=abc123");
    expect(withToken("/api/library/7/original?v=2026", "abc123")).toBe("/api/library/7/original?v=2026&t=abc123");
    expect(withToken("data:image/png;base64,AAAA", "abc123")).toBe("data:image/png;base64,AAAA");
    expect(withToken("https://example.com/a.png", "abc123")).toBe("https://example.com/a.png");
  });

  it("is left as it is without a token", () => {
    expect(withToken("/api/figures/f1/image", null)).toBe("/api/figures/f1/image");
  });
});

describe("a picture's address as it is kept (a figure pasted into a note)", () => {
  const origin = "http://127.0.0.1:51234";
  it("loses the token, and becomes the page's own path", () => {
    expect(withoutToken(`${origin}/api/figures/f1/image?t=abc123`, origin)).toBe("/api/figures/f1/image");
    expect(withoutToken(`${origin}/api/library/7/snapshot/image/2?v=2026&t=abc123`, origin)).toBe("/api/library/7/snapshot/image/2?v=2026");
    expect(withoutToken("/api/art/x/image?t=abc123", origin)).toBe("/api/art/x/image");
  });

  it("leaves any other address as it is", () => {
    expect(withoutToken("data:image/png;base64,AAAA", origin)).toBe("data:image/png;base64,AAAA");
    expect(withoutToken("https://example.com/a.png?t=1", origin)).toBe("https://example.com/a.png?t=1");
    expect(withoutToken("http://127.0.0.1:9999/api/figures/f/image?t=1", origin)).toBe("http://127.0.0.1:9999/api/figures/f/image?t=1");
    expect(withoutToken(`${origin}/logo.svg?t=1`, origin)).toBe(`${origin}/logo.svg?t=1`);
  });
});
