import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEED_MANIFEST } from "../src/feeds/manifest";
import { LINKUP_TYPES } from "../src/listener/real";
import { assertRegistry, buildRegistry, loadRegistry, type RegistryEntry } from "../src/registry";
import type { RegistryKind } from "../src/registry/schema";
import { SHOWABLE_WIDGET_IDS, WIDGETS_DATA } from "../src/registry/widgets-data";
import { PLUGIN_IDS } from "../src/studio/lists";
import { buildTargets } from "../src/visibility/targets";

/**
 * D2: every tool, source adapter, answer engine and plugin in the code has a registry entry, and the registry lists nothing that is not in
 * the code. Same pattern as `guard-coverage.test.ts`: the source is read, so a new `createTool(` or a new adapter fails here until someone
 * declares its risk and terms in `src/registry/` on purpose.
 */
const SRC = new URL("../src/", import.meta.url).pathname;
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
const SOURCES: Record<string, string> = Object.fromEntries(walk(SRC).map((p) => [p.slice(SRC.length), readFileSync(p, "utf8")]));

/** Ids built from a variable, listed by hand per file (like COMPUTED in the guard test). */
const COMPUTED_SOURCE_IDS: Record<string, string[]> = { "listener/sources/linkup.ts": LINKUP_TYPES.map((t) => `linkup:${t}`) };

type Found = Array<{ id: string; kind: RegistryKind }>;
/** What the code defines. An id that is not a literal and not listed by hand comes back as `<file>:computed`, so it can never pass silently. */
function scan(srcs: Record<string, string>): Found {
  const out: Found = [];
  for (const [file, text] of Object.entries(srcs)) {
    if (file.startsWith("registry/")) continue; // the registry itself names ids; it is what is checked, not a definition
    for (const m of text.matchAll(/\bcreateTool\(/g)) {
      const id = /^\s*\{[\s\S]{0,200}?\bid:\s*"([^"]+)"/.exec(text.slice(m.index + m[0].length))?.[1];
      out.push({ id: id ?? `${file}:computed`, kind: "agent_tool" });
    }
    for (const m of text.matchAll(/\):\s*(?:SourceAdapter|AdLibraryAdapter)\s*\{/g)) {
      const body = text.slice(m.index, m.index + 3000);
      const literal = /\bid:\s*"([^"]+)"/.exec(body)?.[1];
      const ids = literal ? [literal] : COMPUTED_SOURCE_IDS[file] ?? [`${file}:computed`];
      for (const id of ids) out.push({ id, kind: "source" });
    }
    for (const m of text.matchAll(/\bid:\s*"([^"]+)",\s*engineId:/g)) out.push({ id: m[1]!, kind: "answer_engine" });
    for (const m of text.matchAll(/\bblocked\("([^"]+)",\s*"[^"]+",\s*"(?:api|scraped)"\)/g)) out.push({ id: m[1]!, kind: "answer_engine" });
  }
  return out;
}

/** Everything that exists at runtime: the targets `buildTargets` returns (with every key set), the plugin ids and the feeds. */
const noFetch = (() => { throw new Error("no network in tests"); }) as unknown as typeof fetch;
const allKeys = { OPENAI_API_KEY: "k", VIS_MODEL_OPENAI: "m", ANTHROPIC_API_KEY: "k", VIS_MODEL_ANTHROPIC: "m", GOOGLE_GENERATIVE_AI_API_KEY: "k", VIS_MODEL_GEMINI: "m", PERPLEXITY_API_KEY: "k", VIS_MODEL_PERPLEXITY: "m" };
const runtime: Found = [
  ...buildTargets(allKeys, noFetch).map((t) => ({ id: t.id, kind: "answer_engine" as const })),
  ...buildTargets({}, noFetch).map((t) => ({ id: t.id, kind: "answer_engine" as const })),
  ...PLUGIN_IDS.map((id) => ({ id, kind: "plugin" as const })),
  ...FEED_MANIFEST.map((f) => ({ id: `feed:${f.id}`, kind: "source" as const })),
  ...WIDGETS_DATA.map((w) => ({ id: `widget:${w.id}`, kind: "widget" as const })),
];
/**
 * Listed before the code exists, so the registry names the tool from the start (#158 D8.1). Each one stays off in every env until its
 * brick builds it: H31 (D8.7) adds the `visualise` createTool, turns `studio.visualise` on for dev and takes it out of this list.
 */
const RESERVED: Found = [{ id: "studio.visualise", kind: "agent_tool" }];

const registry = new Map(buildRegistry({ readFile: () => { throw new Error("no file"); } }).map((e) => [e.id, e.kind]));
const missing = (found: Found, reg: Map<string, RegistryKind>): string[] =>
  [...new Set(found.filter((f) => reg.get(f.id) !== f.kind).map((f) => `${f.kind} ${f.id}`))];

describe("every tool and adapter in the code is in the registry", () => {
  const found = [...scan(SOURCES), ...runtime];

  it("finds the tools and adapters that exist today", () => {
    const ids = new Set(found.map((f) => f.id));
    for (const id of ["searchEvidence", "getSignals", "getBrief", "replay", "linkup:forum", "openai", "stub", "chatgpt-ui-scrape", "gsc",
      "adlib:google", "adlib:meta", "adlib:microsoft"]) expect(ids.has(id), id).toBe(true);
  });

  it("each createTool id, source adapter, answer engine and plugin has an entry of the right kind", () => {
    expect(missing(found, registry), "add these to src/registry/ with their risk and terms").toEqual([]);
  });

  it("the registry lists nothing that is not in the code", () => {
    const real = new Set([...found, ...RESERVED].map((f) => `${f.kind} ${f.id}`));
    const stale = [...registry].filter(([id, kind]) => !real.has(`${kind} ${id}`)).map(([id, kind]) => `${kind} ${id}`);
    expect(stale).toEqual([]);
  });

  describe("catches what nobody registered", () => {
    // Only what the planted file adds is compared, so a real gap fails the test above and not these.
    const before = new Set(missing(scan(SOURCES), registry));
    const plant = (file: string, text: string) => missing(scan({ ...SOURCES, [file]: text }), registry).filter((m) => !before.has(m));
    it("a planted createTool with a literal id", () => {
      expect(plant("planted/tool.ts", `export const t = createTool({\n  id: "plantedTool",\n  description: "x",\n});`)).toEqual(["agent_tool plantedTool"]);
    });
    it("a planted createTool whose id is not a literal", () => {
      expect(plant("planted/tool.ts", `const name = "a";\nexport const t = createTool({ description: "x", id: name });`)).toEqual(["agent_tool planted/tool.ts:computed"]);
    });
    it("a planted source adapter", () => {
      expect(plant("planted/source.ts", `export function fooAdapter(): SourceAdapter {\n  return { id: "foo", paid: false, pageSize: 1 } as never;\n}`)).toEqual(["source foo"]);
    });
    it("a planted ad-library adapter", () => {
      expect(plant("planted/adlib.ts", `export function createFooAdLibrary(): AdLibraryAdapter {\n  return { id: "adlib:foo", library: "foo", paid: false } as never;\n}`)).toEqual(["source adlib:foo"]);
    });
    it("a planted answer engine target", () => {
      expect(plant("planted/engine.ts", `const SPECS = [{ key: "NEW", id: "newengine", engineId: "newengine", envKey: "K", envModel: "M" }];`)).toEqual(["answer_engine newengine"]);
    });
    it("a tool registered under the wrong kind", () => {
      const wrong = new Map(registry);
      wrong.set("getBrief", "plugin");
      expect(missing(scan(SOURCES), wrong).filter((m) => !before.has(m))).toEqual(["agent_tool getBrief"]);
    });
  });
});

describe("widgets and reserved tools (H26, #158 D8.1)", () => {
  const entries = buildRegistry({ readFile: () => { throw new Error("no file"); } });
  const widgets = entries.filter((e) => e.kind === "widget");
  const envs = [{}, { DEPLOY_ENV: "development" }, { DEPLOY_ENV: "production" }];

  it("each reserved tool is listed and off in every env", () => {
    for (const r of RESERVED) {
      const e = entries.find((x) => x.id === r.id);
      expect(e?.kind, r.id).toBe(r.kind);
      for (const env of envs) expect(e!.enabled(env), `${r.id} ${JSON.stringify(env)}`).toBe(false);
    }
  });

  it("studio.visualise reads founder data, read only, terms ok and dated, dev runs only", () => {
    expect(entries.find((e) => e.id === "studio.visualise")).toMatchObject({
      risk: ["read_founder_data"], access: "read", terms: "ok", termsCheckedOn: "2026-11-18", envNames: [], hosts: [], runTypes: ["dev"],
    });
  });

  it("lists one widget entry per mirrored widget, built from widgets-data.ts", () => {
    expect(widgets.map((e) => e.id)).toEqual(WIDGETS_DATA.map((w) => `widget:${w.id}`));
    for (const w of WIDGETS_DATA) expect(widgets.find((e) => e.id === `widget:${w.id}`)!.widget, w.id).toEqual({ group: w.group, studio: w.studio });
  });

  it("each widget entry reads our own tables: no host, no env, no price, terms ok and dated, every run type, on", () => {
    for (const e of widgets) {
      expect(e, e.id).toMatchObject({ risk: ["read_founder_data"], access: "read", envNames: [], hosts: [], terms: "ok", termsCheckedOn: "2026-11-18",
        runTypes: ["dev", "internal_test", "customer"] });
      expect(e.price, e.id).toBeUndefined();
      for (const env of envs) expect(e.enabled(env), e.id).toBe(true);
    }
  });

  it("the mirror marks competitor changes, share, visibility and sentiment showable, and 15 at most", () => {
    expect([...SHOWABLE_WIDGET_IDS]).toEqual(["competitor-changes", "visibility", "share", "sentiment"]);
    expect(SHOWABLE_WIDGET_IDS.length).toBeLessThanOrEqual(15);
  });

  describe("the loader refuses a widget the mirror does not know", () => {
    const planted = (over: Partial<RegistryEntry>): RegistryEntry => ({ ...widgets.find((e) => e.id === "widget:share")!, ...over });

    it("the committed list passes", () => {
      expect(() => loadRegistry({})).not.toThrow();
    });
    it("a planted showable widget that is not showable in the mirror", () => {
      const e = planted({ id: "widget:persona-cards", widget: { group: "customers", studio: "showable" } });
      expect(() => assertRegistry([...entries.filter((x) => x.id !== e.id), e], {})).toThrow(/showable/);
    });
    it("a planted showable widget that is not in the mirror at all", () => {
      expect(() => assertRegistry([...entries, planted({ id: "widget:planted-chart", widget: { group: "showing-up", studio: "showable" } })], {})).toThrow(/showable/);
    });
    it("a planted widget that is not in the mirror, or sits in another group", () => {
      expect(() => assertRegistry([...entries, planted({ id: "widget:planted-chart", widget: { group: "showing-up", studio: "dashboard_only" } })], {})).toThrow(/mirror/);
      const moved = planted({ widget: { group: "google", studio: "showable" } });
      expect(() => assertRegistry([...entries.filter((x) => x.id !== moved.id), moved], {})).toThrow(/mirror/);
    });
  });
});
