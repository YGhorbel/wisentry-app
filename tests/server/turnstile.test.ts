// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "@/server/waitlist/turnstile";
import { clientIp, hashIp } from "@/server/waitlist/client-ip";

const reply = (body: unknown, status = 200) =>
  vi.fn<(...a: unknown[]) => Promise<Response>>(async () => new Response(JSON.stringify(body), { status }));

describe("verifyTurnstile", () => {
  it("passes when Cloudflare says success", async () => {
    const f = reply({ success: true });
    expect(await verifyTurnstile("tok", "203.0.113.9", "sec", f as typeof fetch)).toBe(true);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = init.body as URLSearchParams;
    expect([body.get("secret"), body.get("response"), body.get("remoteip")]).toEqual(["sec", "tok", "203.0.113.9"]);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("fails when Cloudflare says no", async () => {
    expect(await verifyTurnstile("tok", null, "sec", reply({ success: false }) as typeof fetch)).toBe(false);
  });

  it("fails without calling Cloudflare when the token is empty", async () => {
    const f = reply({ success: true });
    expect(await verifyTurnstile("", null, "sec", f as typeof fetch)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("fails closed when Cloudflare errors or is unreachable", async () => {
    expect(await verifyTurnstile("tok", null, "sec", reply({ success: true }, 500) as typeof fetch)).toBe(false);
    const down = vi.fn(async () => { throw new Error("network"); });
    expect(await verifyTurnstile("tok", null, "sec", down as typeof fetch)).toBe(false);
  });
});

describe("clientIp", () => {
  it("reads the CloudFront viewer address, v4 and v6", () => {
    expect(clientIp(new Headers({ "cloudfront-viewer-address": "203.0.113.9:443" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "cloudfront-viewer-address": "[2001:db8::1]:443" }))).toBe("2001:db8::1");
    expect(clientIp(new Headers({ "cloudfront-viewer-address": "2001:db8::1:443" }))).toBe("2001:db8::1");
  });

  it("ignores x-forwarded-for and returns null without the header", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }))).toBeNull();
  });
});

describe("hashIp", () => {
  it("is a stable salted sha256 that never contains the ip", () => {
    const h = hashIp("203.0.113.9", "salt");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(hashIp("203.0.113.9", "salt"));
    expect(h).not.toBe(hashIp("203.0.113.9", "other"));
    expect(hashIp(null, "salt")).toBe(hashIp(null, "salt"));
  });
});
