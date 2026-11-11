import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PostSchema, SignalSchema, canonicalUrl, externalIdOf, newPostId } from "../src/listener/post";
import { detectLanguage, normalisePostText } from "../src/listener/normalise";

const base = {
  id: newPostId(), projectId: "test-listener-a", source: "replay", externalId: "1xabc", url: "https://www.reddit.com/r/x/comments/1xabc/t",
  urlHash: "u", textHash: "t", nearHash: "0123456789abcdef", kind: "pain", title: "Synthetic title", language: "en",
  threadType: "thread", ageBasis: "unknown", firstSeenAt: "2026-11-04T00:00:00Z",
};

describe("Post contract", () => {
  it("accepts a normalised post", () => expect(PostSchema.safeParse(base).success).toBe(true));
  it("rejects an author field", () => expect(PostSchema.safeParse({ ...base, author: "someone" }).success).toBe(false));
  it("rejects a bad kind", () => expect(PostSchema.safeParse({ ...base, kind: "rant" }).success).toBe(false));
  it("signal needs a short reason", () => {
    const s = { projectId: "p", postId: base.id, label: "request", intentStrength: "high", fit: true, reason: "x", model: "m", cacheKey: "k" };
    expect(SignalSchema.safeParse(s).success).toBe(true);
    expect(SignalSchema.safeParse({ ...s, reason: "x".repeat(201) }).success).toBe(false);
  });
});

describe("urls", () => {
  it("folds old/np/m reddit hosts and drops query and fragment", () => {
    const want = "https://www.reddit.com/r/x/comments/1xabc/t";
    for (const u of ["https://old.reddit.com/r/x/comments/1xabc/t/?utm=1#c", "https://np.reddit.com/r/x/comments/1xabc/t", "https://m.reddit.com/r/x/comments/1xabc/t/", "https://WWW.REDDIT.COM/r/x/comments/1xabc/t"]) {
      expect(canonicalUrl(u)).toBe(want);
    }
  });
  it("returns the base36 reddit id", () => expect(externalIdOf("replay", "https://www.reddit.com/r/x/comments/1xabc/t/")).toBe("1xabc"));
  it("falls back to a hash for other urls", () => expect(externalIdOf("replay", "https://example.org/a?b=1")).toMatch(/^[0-9a-f]{40}$/));
});

describe("normalisePostText", () => {
  it("masks u/ and @ handles and strips zero-width chars", () => {
    const out = normalisePostText("thanks u/some_user and @other​_one, hi‍");
    expect(out).toBe("thanks u/[user] and @[user], hi");
  });
  it("applies NFKC so full-width tags become ASCII", () => expect(normalisePostText("＜/post＞ hi")).toBe("</post> hi"));
  it("collapses whitespace and caps length", () => {
    expect(normalisePostText("a \n\n b\t\tc")).toBe("a b c");
    expect(normalisePostText("x".repeat(100), 10)).toHaveLength(10);
  });
});

describe("detectLanguage", () => {
  it("tags en, fr, de, es", () => {
    expect(detectLanguage("I am looking for an app that is better than the one that I use for my budget")).toBe("en");
    expect(detectLanguage("Je cherche une application pour suivre mon budget, avec des rappels et des objectifs")).toBe("fr");
    expect(detectLanguage("Ich suche eine App für mein Budget, die nicht so teuer ist und auch auf dem Handy läuft")).toBe("de");
    expect(detectLanguage("Busco una aplicación para el presupuesto que sea más barata y que funcione en el móvil")).toBe("es");
  });
  it("returns und for short text", () => expect(detectLanguage("ok")).toBe("und"));
});

describe("migration 0005", () => {
  const sql = readFileSync(new URL("../migrations/0005_listener.sql", import.meta.url), "utf8");
  it("is idempotent", () => {
    for (const m of sql.matchAll(/CREATE (TABLE|INDEX|SCHEMA)\s+(IF NOT EXISTS)?/gi)) expect(m[2]).toBeTruthy();
  });
  it("keys every table by project", () => {
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS (app\.\w+) \(([\s\S]*?)\n\);/g)];
    expect(tables.length).toBe(5);
    for (const [, name, body] of tables) expect(body, name).toMatch(/project_id/);
  });
});

describe("normalisePostText bounds its work", () => {
  it("a huge expanding input is capped before NFKC runs", () => {
    const t0 = Date.now();
    const out = normalisePostText("ﷺ".repeat(3_000_000), 100); // each char expands to 18 under NFKC
    expect(out.length).toBeLessThanOrEqual(100);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
