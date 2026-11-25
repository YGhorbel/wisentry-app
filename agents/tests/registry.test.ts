import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REGISTRY_KINDS, RegistryEntrySchema, safeEnabled, type RegistryEntry } from "../src/registry/schema";
import { assertRegistry, buildRegistry, loadRegistry } from "../src/registry";

const base = (over: Partial<RegistryEntry> = {}): RegistryEntry => ({
  id: "x", kind: "plugin", name: "X", description: "x", risk: ["read_public"], terms: "needs_review",
  envNames: [], hosts: [], access: "read", runTypes: ["internal_test"], classes: "all", enabled: () => false, ...over,
});
const noFile = () => { throw new Error("no file"); };
const PRELAUNCH = "pre-launch internal use, founder approval 2026-11-19; terms review with advisor before launch";

describe("registry schema (D2)", () => {
  it("accepts every D2 kind plus the widget kind", () => {
    expect(REGISTRY_KINDS).toEqual(["plugin", "source", "answer_engine", "agent_tool", "mcp_server", "widget"]);
    const widget = { group: "showing-up", studio: "dashboard_only" } as const;
    for (const kind of REGISTRY_KINDS) expect(RegistryEntrySchema.safeParse(base({ kind, ...(kind === "widget" ? { widget } : {}) })).success, kind).toBe(true);
  });
  it("H26: a widget entry needs its widget object and no hosts; no other kind has one; ids may hold a dot", () => {
    const widget = { group: "customers", studio: "dashboard_only" } as const;
    expect(RegistryEntrySchema.safeParse(base({ kind: "widget" })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ kind: "widget", widget, hosts: ["example.com"] })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ kind: "plugin", widget })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ kind: "widget", widget: { group: "nope", studio: "showable" } as never })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ kind: "widget", widget: { ...widget, studio: "maybe" } as never })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ kind: "widget", widget: { ...widget, extra: 1 } as never })).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ id: "studio.visualise", kind: "agent_tool" })).success).toBe(true);
  });
  it("refuses an unknown kind, risk or terms word, and an env value in place of a name", () => {
    expect(RegistryEntrySchema.safeParse({ ...base(), kind: "scraper" }).success).toBe(false);
    expect(RegistryEntrySchema.safeParse({ ...base(), risk: ["delete_all"] }).success).toBe(false);
    expect(RegistryEntrySchema.safeParse({ ...base(), terms: "cleared" }).success).toBe(false);
    expect(RegistryEntrySchema.safeParse(base({ envNames: ["sk-live-123"] })).success).toBe(false);
  });
  it("refuses an entry without an enabled function", () => {
    const { enabled: _e, ...rest } = base();
    expect(RegistryEntrySchema.safeParse(rest).success).toBe(false);
  });
  it("safeEnabled turns a throw, a truthy value or a promise into false, and keeps a real true", () => {
    expect(safeEnabled(() => { throw new Error("boom"); })({})).toBe(false);
    expect(safeEnabled((() => "yes") as unknown as () => boolean)({})).toBe(false);
    expect(safeEnabled((() => Promise.resolve(true)) as unknown as () => boolean)({})).toBe(false);
    expect(safeEnabled(() => true)({})).toBe(true);
  });
});

describe("boot assert", () => {
  it("passes a clean list", () => {
    expect(() => assertRegistry([base()], {}, [])).not.toThrow();
  });
  it("refuses write_external and code_exec", () => {
    expect(() => assertRegistry([base({ risk: ["write_external"] })], {}, [])).toThrow(/write_external/);
    expect(() => assertRegistry([base({ risk: ["read_public", "code_exec"] })], {}, [])).toThrow(/code_exec/);
  });
  it("refuses a banned host and its subdomains", () => {
    expect(() => assertRegistry([base({ hosts: ["reddit.com"] })], {}, [])).toThrow(/banned/);
    expect(() => assertRegistry([base({ hosts: ["old.reddit.com"] })], {}, [])).toThrow(/banned/);
    expect(() => assertRegistry([base({ hosts: ["api.x.com"] })], {}, [])).toThrow(/banned/);
  });
  it("refuses ok terms without the date of the terms check", () => {
    expect(() => assertRegistry([base({ terms: "ok" })], {}, [])).toThrow(/termsCheckedOn/);
    expect(() => assertRegistry([base({ terms: "ok", termsCheckedOn: "18/11/2026" })], {}, [])).toThrow();
    expect(() => assertRegistry([base({ terms: "ok", termsCheckedOn: "2026-11-18" })], {}, [])).not.toThrow();
  });
  it("refuses an MCP server that is switched on, and keeps one that is only listed", () => {
    expect(() => assertRegistry([base({ kind: "mcp_server", enabled: () => true })], {}, [])).toThrow(/mcp_server/);
    expect(() => assertRegistry([base({ kind: "mcp_server", enabled: (env) => env.SOME_MCP === "1" })], { SOME_MCP: "1" })).toThrow(/mcp_server/);
    expect(() => assertRegistry([base({ kind: "mcp_server" })], {}, [])).not.toThrow();
  });
  it("runs at server boot, next to assertBedrockOnly", () => {
    const boot = readFileSync(new URL("../src/mastra/index.ts", import.meta.url), "utf8");
    expect(boot).toMatch(/^const registryEntries = loadRegistry\(\);/m); // C3: the checked entries feed the class resolver
  });
  it("refuses two entries with the same id", () => {
    expect(() => assertRegistry([base(), base()], {}, [])).toThrow(/twice/);
  });
});

describe("buildRegistry", () => {
  const entries = buildRegistry({ readFile: noFile });
  const byId = new Map(entries.map((e) => [e.id, e]));

  it("the committed registry passes the boot assert", () => {
    expect(() => loadRegistry({})).not.toThrow();
  });
  it("lists the four plugins, the visibility targets, the listener sources and the insight tools", () => {
    for (const id of ["gsc", "bing", "ga4", "linkup"]) expect(byId.get(id)?.kind, id).toBe("plugin");
    for (const id of ["stub", "openai", "anthropic", "gemini", "perplexity", "gemini-ungrounded", "ai-overview-scrape", "chatgpt-ui-scrape"]) expect(byId.get(id)?.kind, id).toBe("answer_engine");
    for (const id of ["replay", "linkup:forum", "linkup:community", "linkup:review", "linkup:news"]) expect(byId.get(id)?.kind, id).toBe("source");
    for (const id of ["searchEvidence", "getSignals", "getBrief"]) expect(byId.get(id)?.kind, id).toBe("agent_tool");
  });
  it("has the 34 mirrored widgets (H26) and no MCP server entry yet", () => {
    expect(entries.filter((e) => e.kind === "widget")).toHaveLength(34);
    expect(entries.filter((e) => e.kind === "mcp_server")).toEqual([]);
  });
  it("maps a cleared feed to ok with its date, a pending feed to needs_review, and a blocked feed to blocked", () => {
    const feeds = buildRegistry({ readFile: noFile, feeds: [
      { id: "good-news", url: "https://news.example/feed.xml", termsStatus: "cleared", termsCheckedOn: "2026-11-01" },
      { id: "maybe-news", url: "https://maybe.example/rss", termsStatus: "pending" },
      { id: "no-news", url: "https://no.example/rss", termsStatus: "blocked", termsCheckedOn: "2026-11-02" },
    ] }).filter((e) => e.id.startsWith("feed:"));
    const f = Object.fromEntries(feeds.map((e) => [e.id, e]));
    expect(f["feed:good-news"]).toMatchObject({ kind: "source", terms: "ok", termsCheckedOn: "2026-11-01", hosts: ["news.example"] });
    expect(f["feed:maybe-news"]).toMatchObject({ terms: "needs_review" });
    expect(f["feed:maybe-news"]!.termsCheckedOn).toBeUndefined();
    expect(f["feed:no-news"]).toMatchObject({ terms: "blocked", runTypes: [] });
    expect(f["feed:good-news"]!.enabled({})).toBe(true);
    expect(f["feed:maybe-news"]!.enabled({})).toBe(false);
  });
  it("takes the terms and price of each visibility target from the target itself", () => {
    expect(byId.get("openai")).toMatchObject({ terms: "internal_test_only", price: { typicalUsd: 0.02, worstUsd: 0.05 }, hosts: ["api.openai.com"] });
    expect(byId.get("chatgpt-ui-scrape")).toMatchObject({ terms: "blocked", runTypes: [] });
    expect(byId.get("stub")).toMatchObject({ terms: "ok", runTypes: ["dev"] });
  });
  it("enabled follows the existing loaders and only a boolean leaves", () => {
    expect(byId.get("openai")!.enabled({})).toBe(false);
    expect(byId.get("openai")!.enabled({ OPENAI_API_KEY: "k", VIS_MODEL_OPENAI: "m" })).toBe(true);
    expect(byId.get("bing")!.enabled({ BING_WEBMASTER_KEY: "k" })).toBe(true);
    expect(byId.get("gsc")!.enabled({ GSC_KEY_FILE: "/nowhere.json" })).toBe(false); // the file read throws: not configured, no throw
    expect(byId.get("linkup:forum")!.enabled({ LINKUP_API_KEY: "k" })).toBe(false); // the source is off unless LISTENER_SOURCES asks for it
    expect(byId.get("linkup:forum")!.enabled({ LINKUP_API_KEY: "k", LISTENER_SOURCES: "linkup" })).toBe(true);
    expect(byId.get("chatgpt-ui-scrape")!.enabled({})).toBe(false);
    for (const e of entries) expect(typeof e.enabled({}), e.id).toBe("boolean");
  });
  it("carries env names, never env values", () => {
    const env = { OPENAI_API_KEY: "sk-secret-value-1", LINKUP_API_KEY: "lk-secret-value-2", BING_WEBMASTER_KEY: "bing-secret-value-3" };
    const text = JSON.stringify(buildRegistry({ readFile: noFile }).map((e) => ({ ...e, on: e.enabled(env) })));
    for (const v of Object.values(env)) expect(text).not.toContain(v);
    expect(byId.get("openai")!.envNames).toContain("OPENAI_API_KEY");
    expect(byId.get("ga4")!.envNames).toEqual(["GA4_KEY_FILE", "GA4_PROPERTY_ID"]);
  });
  describe("plugin terms (H24 and H32b, founder sign-off 2026-11-18)", () => {
    const doc = () => readFileSync(new URL("../../docs/agents-system/terms-conditions.md", import.meta.url), "utf8");

    it("GSC and GA4 are ok, dated, and run in customer runs", () => {
      for (const id of ["gsc", "ga4"]) {
        expect(byId.get(id), id).toMatchObject({ terms: "ok", termsCheckedOn: "2026-11-18", runTypes: ["dev", "internal_test", "customer"] });
      }
    });
    it("GSC and GA4 carry one short line pointing to their section of the conditions doc", () => {
      expect(byId.get("gsc")!.note).toBe("Founder sign-off 2026-11-18; conditions: docs/agents-system/terms-conditions.md#gsc");
      expect(byId.get("ga4")!.note).toBe("Founder sign-off 2026-11-18; conditions: docs/agents-system/terms-conditions.md#ga4");
    });
    it("the conditions doc has the section each note links to", () => {
      for (const id of ["gsc", "ga4"]) {
        const anchor = byId.get(id)!.note!.split("#")[1];
        expect(doc(), anchor).toMatch(new RegExp(`^## ${anchor}$`, "im"));
      }
    });
    it("the doc lists the GA attribution conditions in the GA4 section only", () => {
      const section = (name: string) => doc().split(/^## /m).find((s) => s.startsWith(`${name}\n`)) ?? "";
      for (const c of ["Google Analytics logo", "link back to Google Analytics", "from Google Analytics"]) {
        expect(section("GA4"), c).toContain(c);
        expect(section("GSC"), c).not.toContain(c);
      }
    });
    it("H34a: Bing and Linkup are internal_test_only, undated, with the pre-launch note (Bing adds own-site data only)", () => {
      expect(byId.get("linkup")).toMatchObject({ terms: "internal_test_only", note: PRELAUNCH });
      expect(byId.get("bing")).toMatchObject({ terms: "internal_test_only", note: `${PRELAUNCH}; own-site data only until founder reads in-product API terms` });
      for (const id of ["bing", "linkup"]) expect(byId.get(id)!.termsCheckedOn, id).toBeUndefined();
    });
    it("keeps the hosts of the four plugins as they were", () => {
      expect(byId.get("gsc")!.hosts).toEqual(["oauth2.googleapis.com", "www.googleapis.com", "searchconsole.googleapis.com"]);
      expect(byId.get("ga4")!.hosts).toEqual(["oauth2.googleapis.com", "analyticsdata.googleapis.com"]);
      expect(byId.get("bing")!.hosts).toEqual(["ssl.bing.com"]);
      expect(byId.get("linkup")!.hosts).toEqual(["api.linkup.so"]);
    });
  });
  describe("pre-launch terms (H34a, founder approval 2026-11-19)", () => {
    it("OpenAI, Anthropic and Perplexity are internal_test_only with the pre-launch note and run in internal tests only", () => {
      for (const id of ["openai", "anthropic", "perplexity"]) {
        expect(byId.get(id), id).toMatchObject({ terms: "internal_test_only", note: PRELAUNCH, runTypes: ["internal_test"] });
        expect(byId.get(id)!.termsCheckedOn, id).toBeUndefined();
      }
    });
    it("Gemini is blocked with the grounding note, runs nowhere and is off even with a key and a model", () => {
      const g = byId.get("gemini")!;
      expect(g).toMatchObject({ terms: "blocked", runTypes: [], note: "blocked: Grounding with Google Search terms forbid caching or analysing grounded results (#170, read 2026-11-18)" });
      expect(g.enabled({ GOOGLE_GENERATIVE_AI_API_KEY: "k", VIS_MODEL_GEMINI: "m", VIS_ALLOW_NEEDS_REVIEW: "1" })).toBe(false);
    });
    it("no internal_test_only entry runs in a customer run", () => {
      const internal = entries.filter((e) => e.terms === "internal_test_only");
      for (const id of ["bing", "linkup", "openai", "anthropic", "perplexity"]) expect(internal.map((e) => e.id), id).toContain(id);
      for (const e of internal) expect(e.runTypes, e.id).not.toContain("customer");
    });
    it("sets nothing to ok: the scrape targets stay blocked and GSC and GA4 keep their sign-off", () => {
      for (const id of ["bing", "linkup", "openai", "anthropic", "perplexity", "gemini"]) expect(byId.get(id)!.terms, id).not.toBe("ok");
      for (const id of ["ai-overview-scrape", "chatgpt-ui-scrape"]) expect(byId.get(id), id).toMatchObject({ terms: "blocked", runTypes: [] });
      for (const id of ["gsc", "ga4"]) expect(byId.get(id), id).toMatchObject({ terms: "ok", termsCheckedOn: "2026-11-18" });
    });
    it("the notes are short and carry no key or env value", () => {
      for (const id of ["bing", "linkup", "openai", "anthropic", "perplexity", "gemini"]) {
        const note = byId.get(id)!.note!;
        expect(note.length, id).toBeLessThanOrEqual(200);
        expect(note, id).not.toMatch(/sk-|key=|[A-Z][A-Z0-9_]{5,}=/);
      }
    });
  });
  // Founder chat step 7: request_capability is the one write entry (it opens an inbox item in our own store, after the founder's yes).
  const WRITE_ALLOWED = ["request_capability"];
  const writers = (list: RegistryEntry[]) => list.filter((e) => e.access === "write").map((e) => e.id);
  it("every entry is read only except request_capability", () => {
    expect(writers(entries)).toEqual(WRITE_ALLOWED);
    for (const e of entries) if (!WRITE_ALLOWED.includes(e.id)) expect(e.access, e.id).toBe("read");
  });
  it("a planted second write entry is caught", () => {
    expect(writers([...entries, base({ id: "planted-writer", access: "write" })])).not.toEqual(WRITE_ALLOWED);
  });
  it("request_capability is an agent tool, own data only, switched on only in a dev deploy", () => {
    const e = byId.get("request_capability")!;
    expect(e).toMatchObject({ kind: "agent_tool", access: "write", risk: ["read_founder_data"], envNames: [], hosts: [], runTypes: ["dev"], classes: "all", terms: "ok" });
    expect(e.enabled({})).toBe(false);
    expect(e.enabled({ DEPLOY_ENV: "production" })).toBe(false);
    expect(e.enabled({ DEPLOY_ENV: " development " })).toBe(true);
  });
});
