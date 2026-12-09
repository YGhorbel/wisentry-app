import { describe, expect, it, vi } from "vitest";
import { memoryLedgerStore } from "../src/ledger/store";
import { createLinkupClient, type Transport } from "../src/linkup/client";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { parseDomains } from "../src/listener/sources/domains";
import { enrichCompany, memoryEnrichCache, type EnrichDeps } from "../src/enrich/company";
import { memorySpendStore } from "../src/spend/store";

const domains = parseDomains([{ domain: "acme.com", type: "competitor", terms: "internal_test_only" }]);
const NOW = new Date("2026-11-17T12:00:00Z");
const HOME = "Acme helps couples track shared expenses in one simple budgeting app. Acme is built for young couples and flat shares who split bills. " + "Filler about the product and how it works. ".repeat(12);
const FACTS = [{ field: "what_it_does", value: "track shared expenses in a budgeting app", quote: "Acme helps couples track shared expenses in one simple budgeting app" }];

function rig(caps: { projectUsd: number; totalUsd: number; dayProjectUsd?: number; dayTotalUsd?: number } = { projectUsd: 5, totalUsd: 50 }, withSpend = true) {
  const calls: string[] = [];
  const transport: Transport = async (url, init) => {
    const path = new URL(url).pathname; calls.push(path);
    if (path === "/v1/search") return { status: 200, json: async () => ({ results: [] }) };
    return { status: 200, json: async () => ({ markdown: HOME }) };
  };
  let t = 0;
  const client = createLinkupClient({ key: "k_secret", transport, now: () => t, sleep: async (ms) => { t += ms; } });
  const extract = vi.fn(async () => ({ kind: "ok" as const, out: { facts: FACTS } as never, usage: { inputTokens: 500, outputTokens: 80 } }));
  const store = memorySpendStore();
  const deps: EnrichDeps = {
    client, domains, ledger: memoryLedgerStore(), cache: memoryEnrichCache(), extract, budget: createBudget({ ...DEFAULT_BUDGET }), clock: () => NOW, model: "bedrock/deepseek.v3.2",
    ...(withSpend ? { spend: { store, clock: () => NOW, caps } } : {}),
  };
  return { deps, store, calls, extract };
}
const pid = () => `test-enrich-${Math.random().toString(36).slice(2, 10)}`;

describe("company enrichment is charged to the monthly record", () => {
  it("charges the Linkup call and the extraction model, ids and numbers only", async () => {
    const r = rig();
    const p = pid();
    const out = await enrichCompany(r.deps, p, { name: "Acme", domain: "acme.com" });
    expect(out.status).toBe("ok");
    const ev = await r.store.events(p);
    expect(ev.every((e) => e.runKind === "enrich")).toBe(true);
    expect(ev.some((e) => e.kind === "paid" && e.usd > 0)).toBe(true);
    expect(ev.find((e) => e.kind === "model")).toMatchObject({ modelId: "bedrock/deepseek.v3.2", inputTokens: 500, outputTokens: 80 });
    expect(JSON.stringify(ev)).not.toContain("Acme");
  });

  it("over the monthly limit nothing is sent to Linkup and the status is budget", async () => {
    const r = rig();
    const p = pid();
    await r.store.append({ projectId: p, runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: NOW });
    const out = await enrichCompany(r.deps, p, { name: "Acme", domain: "acme.com" });
    expect(out.status).toBe("budget");
    expect(r.calls).toHaveLength(0);
    expect(r.extract).not.toHaveBeenCalled();
  });

  it("H21: over the overall day cap nothing is sent and the day cap inbox item offers wait only", async () => {
    const { memoryInboxStore } = await import("../src/inbox/store");
    const inbox = memoryInboxStore();
    const r = rig({ projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 });
    r.deps.spend = { ...r.deps.spend!, inbox };
    const p = pid();
    await r.store.append({ projectId: "other", runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 9.9, at: NOW });
    expect((await enrichCompany(r.deps, p, { name: "Acme", domain: "acme.com" })).status).toBe("budget");
    expect(r.calls).toHaveLength(0);
    expect((await inbox.list(p)).map((i) => [i.gate, i.detail.reason, i.resume.actions])).toEqual([["day_cap", "total_day_cap", ["wait"]]]);
  });

  it("H21b: a refusal is counted under the cap that refused it, not always the monthly one", async () => {
    const day = rig({ projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 });
    const p = pid();
    await day.store.append({ projectId: p, runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 0.9, at: NOW });
    expect(await enrichCompany(day.deps, p, { name: "Acme", domain: "acme.com" })).toMatchObject({ status: "budget", counts: { day_cap: 1 } });
    const month = rig();
    const q = pid();
    await month.store.append({ projectId: q, runKind: "report", runId: "old", kind: "paid", inputTokens: 0, outputTokens: 0, usd: 4.99, at: NOW });
    expect((await enrichCompany(month.deps, q, { name: "Acme", domain: "acme.com" })).counts).toEqual({ monthly_cap: 1 });
  });

  it("at the Linkup day cap nothing is sent, and the stop is counted under the Linkup reason", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = rig();
    r.deps.spend = { ...r.deps.spend!, linkupCaps: { dayProjectUsd: 1, dayTotalUsd: 10 } };
    const p = pid();
    await r.store.append({ projectId: p, runKind: "listener", runId: "old", kind: "paid", vendor: "linkup", inputTokens: 0, outputTokens: 0, usd: 1, at: NOW });
    expect(await enrichCompany(r.deps, p, { name: "Acme", domain: "acme.com" })).toMatchObject({ status: "budget", counts: { linkup_day_cap: 1 } });
    expect(r.calls).toHaveLength(0);
    expect(r.extract).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it("tags its Linkup dollars, so the Linkup caps count them", async () => {
    const r = rig();
    const p = pid();
    await enrichCompany(r.deps, p, { name: "Acme", domain: "acme.com" });
    const paid = (await r.store.events(p)).filter((e) => e.kind === "paid");
    expect(paid.length).toBeGreaterThan(0);
    expect(paid.every((e) => e.vendor === "linkup")).toBe(true);
  });

  it("without a spend record it behaves as before", async () => {
    const r = rig(undefined, false);
    const out = await enrichCompany(r.deps, pid(), { name: "Acme", domain: "acme.com" });
    expect(out.status).toBe("ok");
  });
  it("H18: a caller's wfRunId is written on every enrich event; without one the field stays absent", async () => {
    const r = rig(); const p = pid();
    expect((await enrichCompany({ ...r.deps, wfRunId: "wf-enrich-1" }, p, { name: "Acme", domain: "acme.com" })).status).toBe("ok");
    const ev = await r.store.events(p);
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.wfRunId === "wf-enrich-1")).toBe(true);
    const plain = rig(); const q = pid();
    await enrichCompany(plain.deps, q, { name: "Acme", domain: "acme.com" });
    const ev2 = await plain.store.events(q);
    expect(ev2.length).toBeGreaterThan(0);
    expect(ev2.every((e) => !("wfRunId" in e))).toBe(true);
  });
});
