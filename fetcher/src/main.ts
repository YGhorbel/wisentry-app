import http from "node:http";
import { promises as dns } from "node:dns";
import { CrawleeRenderer } from "./renderer";
import { createHandler } from "./server";

const token = process.env.FETCHER_TOKEN?.trim() ?? "";
if (token.length < 24) throw new Error("FETCHER_TOKEN must be set and at least 24 characters");

const lookup = async (host: string) => (await dns.lookup(host, { all: true })).map((a) => a.address);
const renderer = new CrawleeRenderer({ lookup, noSandbox: process.env.FETCHER_NO_SANDBOX === "1", onDeath: () => process.exit(1) });
await renderer.start();
const handle = createHandler({ token, lookup, render: (u) => renderer.render(u), maxInFlight: 2, healthy: () => renderer.healthy() });

const server = http.createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 8192) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(c as Buffer);
    }
    const method = req.method ?? "GET";
    const out = await handle(new Request(`http://fetcher${req.url ?? "/"}`, { method, headers: req.headers as Record<string, string>, body: ["GET", "HEAD"].includes(method) ? undefined : Buffer.concat(chunks) }));
    res.writeHead(out.status, { "content-type": "application/json" }).end(await out.text());
  } catch {
    // A malformed request must never take the service down.
    if (!res.headersSent) res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "invalid request" }));
  }
});
server.listen(Number(process.env.PORT ?? 4200), process.env.HOST ?? "0.0.0.0");
const stop = async () => {
  server.close();
  await Promise.race([renderer.close(), new Promise((r) => setTimeout(r, 10_000))]);
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
