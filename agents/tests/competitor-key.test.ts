import { beforeEach, describe, expect, it } from "vitest";
import { emptyBrief } from "../src/brief/schema";
import { buildDossier } from "../src/report/explorer";
import { competitorKey } from "../src/visibility/competitor-key";
import { createVisibilityRoutes } from "../src/visibility/routes";
import { seedFromBrief } from "../src/visibility/seed";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";

const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

describe("competitorKey", () => {
  it("uses the host for a URL or a bare domain, and the slug for a plain name", () => {
    expect(competitorKey("https://www.Lumen.example/x")).toBe("lumen.example");
    expect(competitorKey("lumen.example")).toBe("lumen.example");
    expect(competitorKey({ name: "Lumen", domain: "https://www.lumen.example" })).toBe("lumen.example");
    expect(competitorKey("Halo Labs")).toBe("halo-labs");
    expect(competitorKey({ name: "Halo Labs" })).toBe("halo-labs");
    expect(competitorKey({ name: "Halo Labs", domain: "not a domain" })).toBe("halo-labs");
    expect(competitorKey("")).toBe("x");
    expect(competitorKey("!!!")).toBe("x");
  });
});

describe("competitorKey agreement", () => {
  let store: VisStore;
  let routes: Route[];
  beforeEach(() => {
    store = memoryVisStore();
    routes = createVisibilityRoutes({ store, briefs: { latest: async () => null }, internalToken: token, now: () => new Date("2026-11-11T07:00:00Z") }) as unknown as Route[];
  });
  const post = async (body: unknown) => {
    const h = new Headers(good);
    const route = routes.find((r) => r.method === "POST" && r.path === "/visibility/entities")!;
    const res = await route.handler({ req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request("http://agents/x", { method: "POST", headers: h, body: JSON.stringify(body) }), param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: (await res.json()) as { entity: { entityKey: string } } };
  };

  it("seed keys are the same as before for the fixtures", async () => {
    const b = { ...emptyBrief({ projectId: "dev-project", sourceUrl: "https://www.penny.example/x", createdBy: "site" }), version: 1, product: f("Penny"), competitors: f(["Halo Labs", "fieldnote.example", "https://www.Lumen.example/p", "Anki!"]) };
    await seedFromBrief(store, b, {});
    const keys = (await store.listEntities("dev-project")).map((e) => e.entityKey).sort();
    expect(keys).toEqual(["anki", "fieldnote.example", "halo-labs", "lumen.example", "penny.example"]);
  });

  it("the add route and the seed agree, so a duplicate still answers 409", async () => {
    const b = { ...emptyBrief({ projectId: "dev-project", sourceUrl: "https://penny.example", createdBy: "site" }), version: 1, product: f("Penny"), competitors: f(["https://www.fieldnote.example", "Halo Labs"]) };
    await seedFromBrief(store, b, {});
    expect((await post({ name: "Fieldnote", domains: ["fieldnote.example"] })).status).toBe(409);
    expect((await post({ name: "Halo Labs" })).status).toBe(409);
    const ok = await post({ name: "Other Co", domains: ["https://www.other.example"] });
    expect(ok.body.entity.entityKey).toBe(competitorKey({ name: "Other Co", domain: "other.example" }));
  });
});

describe("dossier key", () => {
  const brief = { competitors: { status: "observed", value: ["Halo Labs", "Lumen"], quote: "q" } } as never;
  const ent = (name: string, entityKey: string) => ({ id: "ent_1", projectId: "p", kind: "competitor", name, domains: [], aliases: [], entityKey, source: "user", enabled: true }) as never;

  it("equals the entity's key by case-insensitive name, else competitorKey(name)", () => {
    const d = buildDossier(brief, [], { entities: [ent("lumen", "lumen.example")], today: "2026-11-17" });
    expect(d.map((x) => x.key)).toEqual(["halo-labs", "lumen.example"]);
  });
  it("without entities every key is competitorKey(name)", () => {
    expect(buildDossier(brief, [], { today: "2026-11-17" }).map((x) => x.key)).toEqual(["halo-labs", "lumen"]);
  });
  it("for a competitor seeded from the Brief, key equals the stored entityKey", async () => {
    const store = memoryVisStore();
    const b = { ...emptyBrief({ projectId: "p", sourceUrl: "https://penny.example", createdBy: "site" }), version: 1, product: f("Penny"), competitors: f(["Halo Labs", "fieldnote.example"]) };
    await seedFromBrief(store, b, {});
    const ents = await store.listEntities("p");
    const d = buildDossier(b as never, [], { entities: ents, today: "2026-11-17" });
    for (const x of d) expect(ents.find((e) => e.name === x.competitor)?.entityKey).toBe(x.key);
  });
});
