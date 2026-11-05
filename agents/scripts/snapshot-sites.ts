// Fetch the real-site homepages once and save them locally. Usage: npm run snapshot:sites [-- --only <id>]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fetchPage } from "../src/brief/fetch";
import { dnsLookup, nodeTransport, USER_AGENT } from "../src/brief/transport";

const dir = new URL("../fixtures/real-sites/", import.meta.url);
const manifestUrl = new URL("manifest.json", dir);
const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { sites: Array<Record<string, unknown>> };
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const THROTTLE_MS = 3000;
mkdirSync(new URL("snapshots/", dir), { recursive: true });

let first = true;
for (const site of manifest.sites) {
  if (only && site.id !== only) continue;
  if (!first) await new Promise((r) => setTimeout(r, THROTTLE_MS));
  first = false;
  const res = await fetchPage(String(site.url), { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT, timeoutMs: 20_000 });
  site.fetchedAt = new Date().toISOString();
  if (res.ok) {
    site.status = "ok";
    site.finalUrl = res.finalUrl;
    site.contentHash = createHash("sha256").update(res.html).digest("hex");
    delete site.failure;
    writeFileSync(new URL(`snapshots/${site.id}.json`, dir), JSON.stringify({ id: site.id, url: site.url, finalUrl: res.finalUrl, fetchedAt: site.fetchedAt, html: res.html }));
  } else {
    site.status = "failed";
    site.failure = res.status ? `${res.reason}:${res.status}` : res.reason;
    delete site.contentHash;
  }
  console.log(`${String(site.id).padEnd(16)} ${site.status}${site.failure ? " (" + site.failure + ")" : ""}`);
  writeFileSync(manifestUrl, JSON.stringify(manifest, null, 1));
}
