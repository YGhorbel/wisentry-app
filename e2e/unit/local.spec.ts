import { expect, test } from "@playwright/test";
import { anyAddressOrigin, localUrl, testEmail } from "../lib/local";

// The guards that keep this script on the founder's own machine: these tests need no browser and no running stack.

test.describe("anyAddressOrigin", () => {
  test("keeps the scheme and port and swaps the local host for 0.0.0.0", () => {
    expect(anyAddressOrigin("http://localhost:3000")).toBe("http://0.0.0.0:3000");
    expect(anyAddressOrigin("http://127.0.0.1:3100")).toBe("http://0.0.0.0:3100");
  });

  test("refuses a host that is not local", () => {
    expect(() => anyAddressOrigin("https://wisentry.us")).toThrow(/local/);
  });
});

test.describe("localUrl", () => {
  test("uses the fallback when the variable is unset or blank", () => {
    expect(localUrl(undefined, "http://localhost:3000")).toBe("http://localhost:3000");
    expect(localUrl("  ", "http://localhost:8025")).toBe("http://localhost:8025");
  });

  test("accepts localhost, 127.0.0.1 and [::1] on any port, without a trailing slash", () => {
    expect(localUrl("http://localhost:3001/", "x")).toBe("http://localhost:3001");
    expect(localUrl("http://127.0.0.1:3000", "x")).toBe("http://127.0.0.1:3000");
    expect(localUrl("http://[::1]:8025", "x")).toBe("http://[::1]:8025");
  });

  test("refuses any other host, including look-alikes", () => {
    for (const bad of ["https://wisentry.us", "http://localhost.example.com", "http://10.0.0.5:3000", "http://evil.test#localhost", "http://localhost@evil.test"]) {
      expect(() => localUrl(bad, "http://localhost:3000"), bad).toThrow(/local/);
    }
  });

  test("refuses non-http schemes and garbage", () => {
    for (const bad of ["file:///etc/passwd", "ftp://localhost", "not a url"]) {
      expect(() => localUrl(bad, "http://localhost:3000"), bad).toThrow();
    }
  });
});

test.describe("testEmail", () => {
  test("defaults to a fresh address on example.test for each run", () => {
    const a = testEmail(undefined, "run1");
    expect(a).toBe("founder-run1@example.test");
    expect(testEmail(undefined, "run2")).not.toBe(a);
  });

  test("accepts an address on a .test domain", () => {
    expect(testEmail("founder@example.test", "r")).toBe("founder@example.test");
    expect(testEmail(" Someone@Mail.Test ", "r")).toBe("someone@mail.test");
  });

  test("refuses a real-looking address, so no mail can leave the machine", () => {
    for (const bad of ["founder@gmail.com", "a@example.com", "a@test", "a@example.test.com", "nope"]) {
      expect(() => testEmail(bad, "r"), bad).toThrow(/\.test/);
    }
  });
});
