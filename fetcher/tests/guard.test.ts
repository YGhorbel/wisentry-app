import { describe, expect, it } from "vitest";
import { checkRequestUrl, isAllowedResourceType } from "../src/guard";

const pub = async () => ["93.184.216.34"];

describe("checkRequestUrl", () => {
  it("allows public http(s) on default ports", async () => {
    for (const u of ["https://example.com/", "http://example.com/x?y=1", "https://example.com:443/"]) expect(await checkRequestUrl(u, pub)).toEqual({ ok: true });
  });
  it.each(["ftp://example.com/", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "about:blank", "chrome://settings", "not a url", "https://u:p@example.com/", "https://example.com:8080/", "http://example.com:22/"])("rejects %s", async (u) => {
    expect((await checkRequestUrl(u, pub)).ok).toBe(false);
  });
  it("blocks IP literals and private DNS answers", async () => {
    for (const u of ["http://127.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "http://[::ffff:169.254.169.254]/", "http://2130706433/", "http://10.0.0.1/"]) {
      expect(await checkRequestUrl(u, pub)).toEqual({ ok: false, reason: "blocked_address" });
    }
    expect(await checkRequestUrl("https://evil.test/", async () => ["10.1.2.3"])).toEqual({ ok: false, reason: "blocked_address" });
    expect(await checkRequestUrl("https://mixed.test/", async () => ["93.184.216.34", "127.0.0.1"])).toEqual({ ok: false, reason: "blocked_address" });
  });
  it("fails closed when DNS fails", async () => {
    expect(await checkRequestUrl("https://nx.test/", async () => { throw new Error("ENOTFOUND"); })).toEqual({ ok: false, reason: "blocked_address" });
    expect(await checkRequestUrl("https://empty.test/", async () => [])).toEqual({ ok: false, reason: "blocked_address" });
  });
});

describe("isAllowedResourceType", () => {
  it("allows only what is needed to build and read the page", () => {
    for (const t of ["document", "stylesheet", "script", "xhr", "fetch"]) expect(isAllowedResourceType(t)).toBe(true);
    for (const t of ["image", "media", "font", "websocket", "eventsource", "manifest", "texttrack", "other", "ping", "whatever"]) expect(isAllowedResourceType(t)).toBe(false);
  });
});

describe("extra non-public IPv6 ranges", () => {
  it("blocks local-use NAT64 and deprecated site-local", async () => {
    for (const u of ["http://[64:ff9b:1::1]/", "http://[fec0::1]/"]) expect(await checkRequestUrl(u, async () => [])).toEqual({ ok: false, reason: "blocked_address" });
  });
});
