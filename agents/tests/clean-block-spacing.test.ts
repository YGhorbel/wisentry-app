import { describe, expect, it, vi } from "vitest";
import { cleanHtml } from "../src/brief/clean";
import type { FetchResult } from "../src/brief/fetch";
import { memoryEventStore } from "../src/feeds/events";
import { memoryLeases } from "../src/lease";
import { memoryLedgerStore } from "../src/ledger/store";
import { diffSegments, segments } from "../src/pagewatch/diff";
import { addWatch, runPageWatch, type PageWatchDeps } from "../src/pagewatch/run";
import { memoryPageWatchStore } from "../src/pagewatch/store";

const filler = "Our meal kits arrive every week with fresh ingredients, simple recipes and flexible plans for every household size. ".repeat(4);
const doc = (body: string) => `<html><head><title>T</title></head><body><main><p>${filler}</p>${body}</main></body></html>`;

describe("cleanHtml block spacing", () => {
  it("separates adjacent blocks so each sentence stays separate", () => {
    const text = cleanHtml(doc("<p>Plan A is cheap.</p><p>Plan B is fast.</p>")).text;
    expect(text).not.toContain("cheap.Plan");
    expect(segments(text).slice(-2)).toEqual(["Plan A is cheap.", "Plan B is fast."]);
  });
  it("separates headings, list items, table cells, line breaks and divs", () => {
    const text = cleanHtml(doc("<h2>Pricing</h2><ul><li>One</li><li>Two</li></ul><table><tr><td>Cell</td></tr><tr><td>Row</td></tr></table><div>Alpha</div><div>Beta</div>Gamma<br>Delta")).text;
    expect(text).toMatch(/Pricing\s+One\s+Two\s+Cell\s+Row\s+Alpha\s+Beta\s+Gamma\s+Delta/);
  });
  it("keeps inline elements joined with no extra space", () => {
    const text = cleanHtml(doc("<p>un<span>believ</span><a href='/x'>able</a> <strong>bold</strong><em>ly</em> done.</p>")).text;
    expect(text).toContain("unbelievable boldly done.");
  });
});

describe("page watch with block spacing", () => {
  it("a removed paragraph is a removal only: no added segment, no page_change event", async () => {
    const both = doc("<p>Pro plan costs 12 dollars a month.</p><p>Annual billing saves two months every year.</p>");
    const one = doc("<p>Pro plan costs 12 dollars a month.</p>");
    expect(diffSegments(cleanHtml(both).text, cleanHtml(one).text)).toEqual({ added: [], removed: ["Annual billing saves two months every year."] });

    const queue: FetchResult[] = [both, one].map((html) => ({ ok: true, finalUrl: "https://rivalco.example/pricing", status: 200, html }));
    let now = new Date("2026-11-20T09:00:00Z");
    const deps: PageWatchDeps = {
      store: memoryPageWatchStore(), ledger: memoryLedgerStore(), events: memoryEventStore(), leases: memoryLeases(),
      fetchPage: vi.fn(async () => queue.shift() ?? ({ ok: false, reason: "network_error" } as FetchResult)),
      entities: async () => [{ id: "ent_rival", kind: "competitor", name: "Rivalco", aliases: [], domains: ["rivalco.example"], enabled: true }],
      clock: () => now, log: () => {},
    };
    expect((await addWatch(deps, "p-cb", { entityId: "ent_rival", url: "https://rivalco.example/pricing" })).ok).toBe(true);
    await runPageWatch(deps, "p-cb");
    now = new Date(now.getTime() + 86_400_000);
    const r = await runPageWatch(deps, "p-cb");
    expect(r.counts.changed).toBeUndefined();
    expect(r.counts).toMatchObject({ removed_only: 1 });
    expect(await deps.events.recent("p-cb", "2000-01-01")).toEqual([]);
  });
});
