import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { gzipSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { fetchPage } from "../src/brief/fetch";
import { nodeTransport } from "../src/brief/transport";

let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/robots.txt") return void res.writeHead(404).end();
    if (req.url === "/gz") return void res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync("<html>zipped é</html>"));
    if (req.url === "/big") return void res.writeHead(200, { "content-type": "text/html" }).end("x".repeat(5000));
    res.writeHead(200, { "content-type": "text/html" }).end("<html>plain</html>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const deps = (maxBytes = 1000) => ({ lookup: async () => ["127.0.0.1"], transport: nodeTransport, userAgent: "WisentryBot/0.1", maxBytes, timeoutMs: 2000, unsafeAllowLocalForTests: true });

describe("nodeTransport (local server)", () => {
  it("fetches plain and gzip bodies", async () => {
    expect(await fetchPage(`${base}/`, deps())).toMatchObject({ ok: true, html: "<html>plain</html>" });
    expect(await fetchPage(`${base}/gz`, deps())).toMatchObject({ ok: true, html: "<html>zipped é</html>" });
  });
  it("flags oversize bodies", async () => {
    expect(await fetchPage(`${base}/big`, deps(1000))).toEqual({ ok: false, reason: "too_large" });
  });
  it("is blocked by default for local addresses", async () => {
    const d = { ...deps(), unsafeAllowLocalForTests: false };
    expect(await fetchPage(`${base}/`, d)).toMatchObject({ ok: false });
  });
});
