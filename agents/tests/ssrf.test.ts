import { describe, expect, it } from "vitest";
import { isPublicAddress } from "../src/brief/ssrf";

describe("isPublicAddress", () => {
  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows public %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each([
    "127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1",
    "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "not-an-ip",
  ])("blocks %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
});

describe("isPublicAddress: IPv6 forms that embed IPv4", () => {
  it.each([
    "::ffff:a9fe:a9fe", "::ffff:7f00:1", "::ffff:0a00:0001", "[::ffff:169.254.169.254]".slice(1, -1), "::a9fe:a9fe", "::7f00:1",
    "64:ff9b::a9fe:a9fe", "64:ff9b::7f00:1", "2002:a9fe:a9fe::1", "2002:7f00:1::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "0:0:0:0:0:ffff:7f00:1",
    "198.51.100.7", "203.0.113.9", "192.88.99.1",
  ])("blocks %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it("still allows ordinary public IPv6 and mapped public IPv4", () => {
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicAddress("::ffff:5db8:d822")).toBe(true); // 93.184.216.34
    expect(isPublicAddress("2002:5db8:d822::1")).toBe(true);
  });
});
