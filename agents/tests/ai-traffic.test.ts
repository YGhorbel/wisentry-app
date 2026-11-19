import { describe, expect, it } from "vitest";
import { classifyCrawler, classifyReferral, ipInRanges, aggregateAiTraffic, type AiHit } from "../src/traffic/classify";
import { AI_CRAWLERS, AI_REFERRERS } from "../src/traffic/sources";

const UA = {
  gpt: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot",
  chatgptUser: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  claude: "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  pplx: "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36",
};
const REFS = [{ vendor: "TestVendor", assistant: "TestAssistant", hosts: ["assistant.test"], utmSources: ["assistant.test", "testassist"] }];
const hit = (o: Partial<AiHit>): AiHit => ({ at: "2026-11-17T10:00:00Z", path: "/", ...o });

describe("sources lists", () => {
  it("every entry names its vendor page and the check date", () => {
    expect(AI_CRAWLERS.length).toBeGreaterThan(0);
    for (const c of AI_CRAWLERS) {
      expect(c.sourceUrl).toMatch(/^https:\/\//);
      expect(c.checkedOn).toBe("2026-11-17");
    }
    for (const r of AI_REFERRERS) expect(r.sourceUrl).toMatch(/^https:\/\//);
  });
});

describe("AI_REFERRERS (observed values from issue 101)", () => {
  it("lists ChatGPT, Perplexity, Claude and Gemini, each observed and dated, and no Copilot", () => {
    expect(AI_REFERRERS.map((r) => r.assistant)).toEqual(["ChatGPT", "Perplexity", "Claude", "Gemini"]);
    for (const r of AI_REFERRERS) {
      expect(r.basis).toBe("observed");
      expect(r.checkedOn).toBe("2026-11-17");
      expect(r.sourceUrl).toMatch(/^https:\/\//);
    }
    expect(JSON.stringify(AI_REFERRERS).toLowerCase()).not.toContain("copilot");
  });
  it("classifies a chatgpt.com referrer, a utm_source=chatgpt.com row and the gemini tag", () => {
    expect(classifyReferral({ referrer: "https://chatgpt.com/" })).toEqual({ vendor: "OpenAI", assistant: "ChatGPT" });
    expect(classifyReferral({ utmSource: "chatgpt.com" })).toEqual({ vendor: "OpenAI", assistant: "ChatGPT" });
    expect(classifyReferral({ utmSource: "gemini" })).toEqual({ vendor: "Google", assistant: "Gemini" });
    expect(classifyReferral({ referrer: "https://gemini.google.com/app" })).toMatchObject({ assistant: "Gemini" });
    expect(classifyReferral({ referrer: "https://claude.ai/" })).toMatchObject({ assistant: "Claude" });
  });
  it("matches a perplexity.ai subdomain but not lookalike hosts", () => {
    expect(classifyReferral({ referrer: "https://www.perplexity.ai/search" })).toMatchObject({ assistant: "Perplexity" });
    expect(classifyReferral({ referrer: "https://notchatgpt.com/" })).toBeNull();
    expect(classifyReferral({ referrer: "https://chatgpt.com.evil.example/" })).toBeNull();
    expect(classifyReferral({ referrer: "https://google.com/" })).toBeNull();
    expect(classifyReferral({ utmSource: "notchatgpt.com" })).toBeNull();
  });
});

describe("classifyCrawler", () => {
  it("maps known user agents to vendor, bot and the stated purpose", () => {
    expect(classifyCrawler(UA.gpt)).toMatchObject({ vendor: "OpenAI", bot: "GPTBot", purpose: "training" });
    expect(classifyCrawler(UA.chatgptUser)).toMatchObject({ vendor: "OpenAI", bot: "ChatGPT-User", purpose: "user-fetch" });
    expect(classifyCrawler(UA.claude)).toMatchObject({ vendor: "Anthropic", bot: "ClaudeBot", purpose: "training" });
    expect(classifyCrawler(UA.pplx)).toMatchObject({ vendor: "Perplexity", bot: "PerplexityBot", purpose: "search" });
  });
  it("is case-insensitive and ignores browsers, empty and missing agents", () => {
    expect(classifyCrawler("gptbot/1.0")?.bot).toBe("GPTBot");
    expect(classifyCrawler(UA.browser)).toBeNull();
    expect(classifyCrawler("")).toBeNull();
    expect(classifyCrawler(undefined)).toBeNull();
  });
  it("does not let a shorter token swallow a longer one", () => {
    expect(classifyCrawler("Claude-SearchBot/1.0")?.bot).toBe("Claude-SearchBot");
    expect(classifyCrawler("OAI-SearchBot/1.0")?.bot).toBe("OAI-SearchBot");
  });
});

describe("classifyReferral", () => {
  it("matches a referrer host, including subdomains and full URLs", () => {
    expect(classifyReferral({ referrer: "https://assistant.test/c/abc?q=secret" }, REFS)).toMatchObject({ vendor: "TestVendor", assistant: "TestAssistant" });
    expect(classifyReferral({ referrer: "https://www.assistant.test/" }, REFS)?.assistant).toBe("TestAssistant");
  });
  it("matches utm_source case-insensitively", () => {
    expect(classifyReferral({ utmSource: "TestAssist" }, REFS)?.assistant).toBe("TestAssistant");
  });
  it("ignores lookalike hosts, other sites and garbage", () => {
    expect(classifyReferral({ referrer: "https://notassistant.test/" }, REFS)).toBeNull();
    expect(classifyReferral({ referrer: "https://google.com/" }, REFS)).toBeNull();
    expect(classifyReferral({ referrer: "not a url" }, REFS)).toBeNull();
    expect(classifyReferral({}, REFS)).toBeNull();
  });
});

describe("ipInRanges", () => {
  it("matches IPv4 CIDR, exact /32 and rejects outside", () => {
    expect(ipInRanges("203.0.113.77", ["203.0.113.0/24"])).toBe(true);
    expect(ipInRanges("203.0.114.1", ["203.0.113.0/24"])).toBe(false);
    expect(ipInRanges("198.51.100.5", ["198.51.100.5/32"])).toBe(true);
    expect(ipInRanges("10.1.2.3", ["0.0.0.0/0"])).toBe(true);
  });
  it("matches IPv6 CIDR, including compressed forms", () => {
    expect(ipInRanges("2001:db8:abcd::1", ["2001:db8::/32"])).toBe(true);
    expect(ipInRanges("2001:db9::1", ["2001:db8::/32"])).toBe(false);
    expect(ipInRanges("2001:db8:0:0:0:0:0:1", ["2001:db8::1/128"])).toBe(true);
  });
  it("never mixes families and returns false on bad input", () => {
    expect(ipInRanges("203.0.113.1", ["2001:db8::/32"])).toBe(false);
    expect(ipInRanges("2001:db8::1", ["203.0.113.0/24"])).toBe(false);
    expect(ipInRanges("nope", ["203.0.113.0/24"])).toBe(false);
    expect(ipInRanges("203.0.113.1", ["garbage", "203.0.113.0/99", ""])).toBe(false);
    expect(ipInRanges("203.0.113.1", [])).toBe(false);
  });
});

describe("aggregateAiTraffic", () => {
  it("counts a crawler as claimed unless ipVerified is true", () => {
    const rows = aggregateAiTraffic([
      hit({ path: "/pricing", userAgent: UA.gpt }),
      hit({ path: "/pricing", userAgent: UA.gpt }),
      hit({ path: "/pricing", userAgent: UA.gpt, ipVerified: true }),
    ]);
    expect(rows).toEqual([{ day: "2026-11-17", path: "/pricing", kind: "crawler", vendor: "OpenAI", name: "GPTBot", purpose: "training", claimed: 2, verified: 1 }]);
  });
  it("keeps a spoofed crawler (ipVerified false) as claimed only", () => {
    const rows = aggregateAiTraffic([hit({ userAgent: UA.claude, ipVerified: false })]);
    expect(rows[0]).toMatchObject({ claimed: 1, verified: 0 });
  });
  it("counts referrals by assistant and treats utm_source like a referrer", () => {
    const rows = aggregateAiTraffic(
      [hit({ path: "/a", referrer: "https://assistant.test/" }), hit({ path: "/a", utmSource: "testassist", userAgent: UA.browser })],
      { referrers: REFS },
    );
    expect(rows).toEqual([{ day: "2026-11-17", path: "/a", kind: "referral", vendor: "TestVendor", name: "TestAssistant", visits: 2 }]);
  });
  it("ignores unknown traffic and normal browsers", () => {
    expect(aggregateAiTraffic([hit({ userAgent: UA.browser }), hit({ referrer: "https://google.com/" }), hit({})], { referrers: REFS })).toEqual([]);
  });
  it("splits counts per page and per UTC day, and strips query and fragment", () => {
    const rows = aggregateAiTraffic([
      hit({ path: "/a?email=x%40y.com#top", userAgent: UA.pplx }),
      hit({ path: "/a", userAgent: UA.pplx }),
      hit({ path: "/b", userAgent: UA.pplx }),
      hit({ path: "/a", userAgent: UA.pplx, at: "2026-11-18T00:00:01Z" }),
    ]);
    expect(rows.map((r) => [r.day, r.path, (r as { claimed: number }).claimed])).toEqual([["2026-11-17", "/a", 2], ["2026-11-17", "/b", 1], ["2026-11-18", "/a", 1]]);
  });
  it("counts a crawler hit once, as a crawler, even with an AI referrer", () => {
    const rows = aggregateAiTraffic([hit({ userAgent: UA.gpt, referrer: "https://assistant.test/" })], { referrers: REFS });
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("crawler");
  });
  it("skips hits with an invalid timestamp", () => {
    expect(aggregateAiTraffic([hit({ at: "not-a-date", userAgent: UA.gpt })])).toEqual([]);
  });
  it("outputs counts only: no ip, raw line, user agent string or referrer", () => {
    const rows = aggregateAiTraffic(
      [{ ...hit({ userAgent: UA.gpt, path: "/p?q=secret-idea" }), ip: "203.0.113.9", raw: "RAW-LOG-LINE" } as AiHit, hit({ referrer: "https://assistant.test/c/zzz", path: "/p" })],
      { referrers: REFS },
    );
    const json = JSON.stringify(rows);
    for (const leak of ["203.0.113.9", "RAW-LOG-LINE", "Mozilla", "secret-idea", "c/zzz", "https://"]) expect(json).not.toContain(leak);
  });
});
