import http from "node:http";
import https from "node:https";
import { promises as dns } from "node:dns";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
import type { Transport } from "./fetch";

export const USER_AGENT = "WisentryBot/0.1 (+https://wisentry.us)";

export const dnsLookup = async (host: string): Promise<string[]> => (await dns.lookup(host, { all: true })).map((a) => a.address);

/** Real transport: connects to the pre-vetted IP (so DNS cannot change between check and connect), caps decoded bytes. */
export const nodeTransport: Transport = ({ url, ip, signal, maxBytes, headers }) =>
  new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const family = ip.includes(":") ? 6 : 4;
    const req = lib.request(
      url,
      {
        method: "GET",
        signal,
        agent: false, // no shared keep-alive pool or env proxy: every request connects to the vetted IP
        headers: { ...headers, "accept-encoding": "gzip, deflate, br" },
        lookup: ((_host: string, opts: { all?: boolean }, cb: (...a: unknown[]) => void) =>
          opts?.all ? cb(null, [{ address: ip, family }]) : cb(null, ip, family)) as never,
        servername: url.hostname,
      },
      (res) => {
        const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
        let stream: Readable = res;
        if (enc === "gzip") stream = res.pipe(createGunzip());
        else if (enc === "deflate") stream = res.pipe(createInflate());
        else if (enc === "br") stream = res.pipe(createBrotliDecompress());
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        const flat: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) flat[k] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
        const done = () => resolve({ status: res.statusCode ?? 0, headers: flat, body: Buffer.concat(chunks).toString("utf8"), truncated });
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            truncated = true;
            req.destroy();
            done();
            return;
          }
          chunks.push(c);
        });
        stream.on("end", done);
        stream.on("error", reject);
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("response aborted")));
      },
    );
    req.on("error", reject);
    req.end();
  });
