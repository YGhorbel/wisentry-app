import { describe, expect, it } from "vitest";
import { fetchPage, type Transport } from "../src/brief/fetch";

const lookup = async () => ["93.184.216.34"];
const xml: Transport = async ({ url }) => ({ status: 200, headers: { "content-type": url.pathname === "/robots.txt" ? "text/plain" : "application/rss+xml; charset=utf-8" }, body: url.pathname === "/robots.txt" ? "" : "<rss></rss>", truncated: false });

describe("fetchPage and XML feeds", () => {
  it("rejects an XML page by default (the Brief reads HTML only)", async () => {
    expect(await fetchPage("https://news.example/feed.xml", { lookup, transport: xml, userAgent: "t" })).toEqual({ ok: false, reason: "bad_content_type" });
  });
  it("reads it when the caller names the extra type, with every other guard still on", async () => {
    expect(await fetchPage("https://news.example/feed.xml", { lookup, transport: xml, userAgent: "t", extraContentTypes: ["xml"] })).toMatchObject({ ok: true, html: "<rss></rss>" });
    expect(await fetchPage("https://news.example/feed.xml", { lookup: async () => ["10.0.0.1"], transport: xml, userAgent: "t", extraContentTypes: ["xml"] })).toMatchObject({ ok: false, reason: "blocked_address" });
  });
});
