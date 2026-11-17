import { describe, expect, it } from "vitest";
import { fetchPage, type Transport } from "../src/brief/fetch";

const transport: Transport = async ({ url }) => {
  if (url.pathname === "/robots.txt") return { status: 404, headers: {} as Record<string, string>, body: "", truncated: false };
  if (url.pathname === "/a") return { status: 301, headers: { location: "/b" }, body: "", truncated: false };
  if (url.pathname === "/b") return { status: 302, headers: { location: "/c" }, body: "", truncated: false };
  return { status: 200, headers: { "content-type": "text/html" }, body: "<html></html>", truncated: false };
};
const deps = { lookup: async () => ["93.184.216.34"], transport, userAgent: "t" };

describe("fetchPage redirect chain", () => {
  it("lists the hops it followed, in order, before the final address", async () => {
    const r = await fetchPage("https://example.com/a", deps);
    expect(r).toMatchObject({ ok: true, finalUrl: "https://example.com/c", chain: ["https://example.com/a", "https://example.com/b"] });
  });
  it("gives an empty chain when there was no redirect", async () => {
    expect(await fetchPage("https://example.com/c", deps)).toMatchObject({ ok: true, chain: [] });
  });
});
