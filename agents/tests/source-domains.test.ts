import { describe, expect, it } from "vitest";
import { entryForUrl, loadDomains, parseDomains, queryable } from "../src/listener/sources/domains";

const e = (domain: string, type = "forum", terms = "internal_test_only", extra = {}) => ({ domain, type, terms, ...extra });

describe("domain allow-list", () => {
  it("the committed file parses and has no duplicates", () => {
    const all = loadDomains();
    expect(all.length).toBeGreaterThanOrEqual(13);
    expect(new Set(all.map((d) => d.domain)).size).toBe(all.length);
  });

  it.each(["https://reddit.com", "reddit.com/r/x", "reddit.com:8080", "*.reddit.com", "Reddit.com", "red dit.com", ""])("an entry %j is refused", (domain) => {
    expect(() => parseDomains([e(domain)])).toThrow();
  });

  it("refuses unknown fields, unknown types and duplicates; one bad entry refuses the whole file", () => {
    expect(() => parseDomains([e("a.com", "forum", "ok", { extra: 1 })])).toThrow();
    expect(() => parseDomains([e("a.com", "blog")])).toThrow();
    expect(() => parseDomains([e("a.com"), e("a.com")])).toThrow(/duplicate/i);
    expect(() => parseDomains([e("a.com"), e("b.com", "forum", "maybe")])).toThrow();
  });

  it("unchecked and blocked entries are never queryable", () => {
    const d = parseDomains([e("a.com", "forum", "unchecked"), e("b.com", "forum", "blocked"), e("c.com", "forum", "ok"), e("d.com", "forum", "internal_test_only")]);
    expect(queryable(d, "forum").map((x) => x.domain)).toEqual(["c.com", "d.com"]);
  });

  it("queryable returns one type, sorted, and at most 50", () => {
    const d = parseDomains([e("z.com"), e("a.com"), e("n.com", "news")]);
    expect(queryable(d, "forum").map((x) => x.domain)).toEqual(["a.com", "z.com"]);
    const many = parseDomains(Array.from({ length: 51 }, (_, i) => e(`site${i}.com`)));
    expect(() => queryable(many, "forum")).toThrow(/50/);
  });

  it("entryForUrl matches subdomains at a dot boundary only", () => {
    const d = parseDomains([e("reddit.com", "community")]);
    expect(entryForUrl(d, "https://www.reddit.com/r/x/comments/abc/t/")?.domain).toBe("reddit.com");
    expect(entryForUrl(d, "http://old.reddit.com/x")?.domain).toBe("reddit.com");
    expect(entryForUrl(d, "https://reddit.com/x")?.domain).toBe("reddit.com");
    expect(entryForUrl(d, "https://REDDIT.com/x")?.domain).toBe("reddit.com");
  });

  it.each(["https://reddit.com.evil.io/x", "https://evilreddit.com/x", "https://reddit.com@evil.io/x", "https://user:pw@reddit.com/x", "https://reddit.com:8443/x", "ftp://reddit.com/x", "javascript:alert(1)", "not a url", "//reddit.com/x", "https://reddit.com\\@evil.io/x", "https://reddit.com/a b", "https://reddit.com%5c@evil.io/x", "https://reddit.com/x\ty"])(
    "look-alike or unsafe url %s does not match", (u) => {
      expect(entryForUrl(parseDomains([e("reddit.com", "community")]), u)).toBeUndefined();
    });

  it("reddit.com is a plain entry; its only special field is the fetch hint", () => {
    const r = loadDomains().find((d) => d.domain === "reddit.com")!;
    expect(Object.keys(r).sort()).toEqual(["domain", "fetch", "terms", "type"]);
    expect(r.terms).toBe("internal_test_only");
  });

  it("trustpilot is unchecked and never queried", () => {
    const all = loadDomains();
    expect(all.find((d) => d.domain === "trustpilot.com")?.terms).toBe("unchecked");
    expect(queryable(all, "review").map((d) => d.domain)).not.toContain("trustpilot.com");
  });
});

describe("safeUrl", () => {
  it("rebuilds https://host/path with no query, fragment or credentials, only for allow-listed hosts", async () => {
    const { safeUrl } = await import("../src/listener/sources/domains");
    const d = parseDomains([e("acme.com", "competitor")]);
    expect(safeUrl(d, "http://www.acme.com/pricing?next=https://evil.io#top")).toBe("https://www.acme.com/pricing");
    expect(safeUrl(d, "https://acme.com")).toBe("https://acme.com/");
    expect(safeUrl(d, "https://evil.io/pricing")).toBeUndefined();
    expect(safeUrl(d, "https://acme.com\\@evil.io/pricing")).toBeUndefined();
  });
});

describe("most specific entry wins", () => {
  it("a blocked subdomain is not shadowed by its queryable parent", async () => {
    const { blockedDomains } = await import("../src/listener/sources/domains");
    const d = parseDomains([e("reddit.com", "community"), e("business.reddit.com", "community", "blocked")]);
    expect(entryForUrl(d, "https://business.reddit.com/x")?.terms).toBe("blocked");
    expect(entryForUrl(d, "https://www.reddit.com/x")?.terms).toBe("internal_test_only");
    expect(blockedDomains(d, "community")).toEqual(["business.reddit.com"]);
  });
});
