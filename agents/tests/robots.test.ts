import { describe, expect, it } from "vitest";
import { robotsAllows } from "../src/brief/robots";

const ua = "WisentryBot";
describe("robotsAllows", () => {
  it("allows everything when there is no rule for us", () => {
    expect(robotsAllows("User-agent: Googlebot\nDisallow: /", ua, "/pricing")).toBe(true);
    expect(robotsAllows("", ua, "/")).toBe(true);
  });
  it("applies the * group", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /private", ua, "/private/x")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /private", ua, "/public")).toBe(true);
  });
  it("prefers our own group over *", () => {
    const r = "User-agent: *\nDisallow: /\n\nUser-agent: WisentryBot\nAllow: /";
    expect(robotsAllows(r, ua, "/")).toBe(true);
  });
  it("longest match wins, Allow beats Disallow on a tie", () => {
    const r = "User-agent: *\nDisallow: /a\nAllow: /a/b";
    expect(robotsAllows(r, ua, "/a/b/c")).toBe(true);
    expect(robotsAllows(r, ua, "/a/x")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /a\nAllow: /a", ua, "/a")).toBe(true);
  });
  it("empty Disallow means allow, comments are ignored, Disallow: / blocks the home page", () => {
    expect(robotsAllows("User-agent: *\nDisallow:", ua, "/x")).toBe(true);
    expect(robotsAllows("# hi\nUser-agent: * # all\nDisallow: / # nope", ua, "/")).toBe(false);
  });
});

describe("robotsAllows hostile input", () => {
  it("a catastrophic wildcard pattern finishes instantly", () => {
    const t0 = Date.now();
    const r = `User-agent: *\nDisallow: /${"a*".repeat(60)}b$`;
    expect(robotsAllows(r, ua, "/" + "a".repeat(5000))).toBe(true);
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it("wildcards and anchors still work", () => {
    const r = "User-agent: *\nDisallow: /*.pdf$\nDisallow: /tmp*/x";
    expect(robotsAllows(r, ua, "/a/b.pdf")).toBe(false);
    expect(robotsAllows(r, ua, "/a/b.pdf?x=1")).toBe(true);
    expect(robotsAllows(r, ua, "/tmp123/x")).toBe(false);
    expect(robotsAllows(r, ua, "/tmp123/y")).toBe(true);
  });
  it("an empty User-agent line does not capture the group", () => {
    expect(robotsAllows("User-agent:\nDisallow: /\n\nUser-agent: *\nAllow: /", ua, "/x")).toBe(true);
  });
  it("ignores patterns over the length cap", () => {
    expect(robotsAllows(`User-agent: *\nDisallow: /${"a".repeat(300)}`, ua, "/" + "a".repeat(300))).toBe(true);
  });
});
