// Render the JS-shell sites once with the local Chromium and save the result next to the plain snapshots.
// Usage: npm run snapshot:rendered [-- <id> <id> ...]   (public pages only, robots.txt obeyed, honest User-Agent)
import { createHash } from "node:crypto";
import { promises as dns } from "node:dns";
import { readFileSync, writeFileSync } from "node:fs";
import { CrawleeRenderer } from "../src/renderer";

const root = new URL("../../agents/fixtures/real-sites/", import.meta.url);
const manifestUrl = new URL("manifest.json", root);
const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { sites: Array<Record<string, any>> };
const ids = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const targets = manifest.sites.filter((s) => (ids.length ? ids.includes(s.id) : s.status === "ok" && s.shell === true));
if (targets.length === 0) throw new Error("No sites to render: pass ids, or mark JS-shell sites with shell:true in manifest.json");

const lookup = async (h: string) => (await dns.lookup(h, { all: true })).map((a) => a.address);
const renderer = new CrawleeRenderer({ lookup });
await renderer.start();
try {
  for (const site of targets) {
    const t0 = Date.now();
    const r = await renderer.render(String(site.url));
    const renderMs = Date.now() - t0;
    site.rendered = { fetchedAt: new Date().toISOString(), renderMs, status: r.ok ? "ok" : "failed", ...(r.ok ? { finalUrl: r.finalUrl, contentHash: createHash("sha256").update(r.html).digest("hex"), visibleChars: r.visibleText.length } : { failure: r.reason }) };
    if (r.ok) writeFileSync(new URL(`snapshots/${site.id}.rendered.json`, root), JSON.stringify({ id: site.id, url: site.url, finalUrl: r.finalUrl, fetchedAt: site.rendered.fetchedAt, renderMs, html: r.html, visibleText: r.visibleText }));
    console.log(`${String(site.id).padEnd(12)} ${site.rendered.status}${r.ok ? ` (${r.visibleText.length} visible chars, ${renderMs} ms)` : ` (${r.reason})`}`);
    await new Promise((res) => setTimeout(res, 3000)); // throttle between sites
  }
} finally {
  await renderer.close();
  writeFileSync(manifestUrl, JSON.stringify(manifest, null, 1));
}
process.exit(0);
