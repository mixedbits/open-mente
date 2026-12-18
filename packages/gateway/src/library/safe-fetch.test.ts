import { createServer, type Server } from "node:http";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { download, isPublicAddress, webFetch, type DownloadOptions, type Fetch } from "./safe-fetch.ts";

const options = (more: Partial<DownloadOptions> = {}): DownloadOptions => ({ accept: "*/*", maxBytes: 1000, signal: AbortSignal.timeout(2000), wanted: () => true, ...more });

/** A web of pages and redirects, with the addresses its names stand for. */
function web(pages: Record<string, string>, names: Record<string, string[]> = {}): Fetch & { asked: { url: string; addresses: string[] | undefined }[] } {
  const asked: { url: string; addresses: string[] | undefined }[] = [];
  const fetchImpl: Fetch = async (url, init) => {
    asked.push({ url, addresses: init?.addresses });
    const page = pages[url];
    if (page === undefined) return new Response("no", { status: 404 });
    return page.startsWith("->") ? new Response(null, { status: 302, headers: { location: page.slice(2) } }) : new Response(page);
  };
  fetchImpl.resolve = async (host) => names[host] ?? ["93.184.216.34"];
  return Object.assign(fetchImpl, { asked });
}

describe("what a saved page can make the app fetch (OV2)", () => {
  it("tells public addresses from those of this computer and private networks", () => {
    for (const address of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:2800:220:1:248:1893:25c8:1946", "64:ff9b::808:808"]) expect(isPublicAddress(address), address).toBe(true);
    const others = ["127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fe80::1%en0", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "2002:7f00:1::", "2001:0:1::", "not an address"];
    for (const address of others) expect(isPublicAddress(address), address).toBe(false);
  });

  it("refuses a private host by its name, however it is written", async () => {
    const net = web({});
    const names = ["localhost", "LOCALHOST.", "a.localhost", "printer.local", "vault.internal", "router", "127.0.0.1", "127.1", "0x7f000001", "2130706433", "017700000001", "[::1]", "[::ffff:127.0.0.1]", "192.168.0.1", "169.254.169.254"];
    for (const name of names) await expect(download(`http://${name}/x`, options(), net), name).rejects.toMatchObject({ problem: "private" });
    expect(net.asked).toEqual([]);
    for (const url of ["file:///etc/passwd", "data:text/plain,x", "javascript:alert(1)", "ftp://x.test/"]) await expect(download(url, options(), net)).rejects.toMatchObject({ problem: "protocol" });
  });

  it("refuses a public name that stands for a private address, and one that stands for both", async () => {
    const net = web({}, { "evil.test": ["127.0.0.1"], "both.test": ["93.184.216.34", "10.0.0.1"], "six.test": ["::1"], "gone.test": [] });
    for (const name of ["evil.test", "both.test", "six.test"]) await expect(download(`https://${name}/`, options(), net)).rejects.toMatchObject({ problem: "private" });
    await expect(download("https://gone.test/", options(), net)).rejects.toMatchObject({ problem: "unreachable" });
    // A host trusted by name isn't trusted for what another name resolves to.
    await expect(download("https://evil.test/", options({ trustedHost: "127.0.0.1" }), net)).rejects.toMatchObject({ problem: "private" });
    expect(net.asked).toEqual([]);
  });

  it("checks every redirect itself, follows a few, and says where the file was in the end", async () => {
    const net = web(
      {
        "https://a.test/": "->/next",
        "https://a.test/next": "->https://b.test/page",
        "https://b.test/page": "hello",
        "https://a.test/name": "->http://127.0.0.1:18790/api/state",
        "https://a.test/address": "->https://evil.test/",
        "https://a.test/file": "->file:///etc/passwd",
        "https://a.test/loop": "->https://a.test/loop",
      },
      { "evil.test": ["192.168.1.1"] },
    );
    const got = await download("https://a.test/", options(), net);
    expect(got).toMatchObject({ url: "https://b.test/page", ok: true });
    expect(Buffer.from(got.bytes!).toString()).toBe("hello");
    // The connection goes to the address that was checked.
    expect(net.asked.at(-1)).toEqual({ url: "https://b.test/page", addresses: ["93.184.216.34"] });
    net.asked.length = 0;
    await expect(download("https://a.test/name", options(), net)).rejects.toMatchObject({ problem: "private" });
    await expect(download("https://a.test/address", options(), net)).rejects.toMatchObject({ problem: "private" });
    await expect(download("https://a.test/file", options(), net)).rejects.toMatchObject({ problem: "protocol" });
    expect(net.asked.map((a) => a.url)).toEqual(["https://a.test/name", "https://a.test/address", "https://a.test/file"]);
    net.asked.length = 0;
    await expect(download("https://a.test/loop", options(), net)).rejects.toMatchObject({ problem: "unreachable" });
    expect(net.asked).toHaveLength(6);
  });

  it("stops at the size limit and at the deadline, even when the server goes on", async () => {
    await expect(download("https://a.test/", options(), web({ "https://a.test/": "x".repeat(1001) }))).rejects.toMatchObject({ problem: "too_large" });
    const silent: Fetch = () => new Promise(() => {});
    await expect(download("https://a.test/", options({ signal: AbortSignal.timeout(30) }), silent)).rejects.toMatchObject({ problem: "timeout" });
    const slow: Fetch = async () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(1)) }));
    await expect(download("https://a.test/", options({ signal: AbortSignal.timeout(30) }), slow)).rejects.toMatchObject({ problem: "timeout" });
  });

  describe("the app's own fetch", () => {
    let server: Server;
    afterEach(() => new Promise((r) => server.close(r)));
    const serve = async (body: Buffer, headers: Record<string, string>) => {
      const hosts: (string | undefined)[] = [];
      server = createServer((req, res) => {
        hosts.push(req.headers.host);
        res.writeHead(200, headers);
        res.end(body);
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      return { port: (server.address() as { port: number }).port, hosts };
    };

    it("connects to the checked address whatever the name stands for, and asks it for the name", async () => {
      const { port, hosts } = await serve(gzipSync("x".repeat(500)), { "content-encoding": "gzip", "content-type": "text/css" });
      const res = await webFetch()(`http://nothing.invalid:${port}/a`, { addresses: ["127.0.0.1"] });
      expect(await res.text()).toBe("x".repeat(500));
      expect(res.headers.get("content-type")).toBe("text/css");
      expect(hosts).toEqual([`nothing.invalid:${port}`]);
    });

    it("counts a packed file by what it unpacks to", async () => {
      const { port } = await serve(gzipSync(Buffer.alloc(5_000_000)), { "content-encoding": "gzip" });
      await expect(download(`http://127.0.0.1:${port}/`, options({ maxBytes: 100_000 }), webFetch({ loopback: true }))).rejects.toMatchObject({ problem: "too_large" });
    });

    it("reaches this computer only when told to, and then no other private address", async () => {
      const { port } = await serve(Buffer.from("local"), {});
      await expect(download(`http://127.0.0.1:${port}/`, options(), webFetch())).rejects.toMatchObject({ problem: "private" });
      const local = webFetch({ loopback: true });
      expect(await download(`http://127.0.0.1:${port}/`, options(), local)).toMatchObject({ ok: true });
      await expect(download("http://192.168.1.1/", options(), local)).rejects.toMatchObject({ problem: "private" });
    });
  });
});
