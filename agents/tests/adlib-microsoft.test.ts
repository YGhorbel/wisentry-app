import { describe, expect, it } from "vitest";
import { createMicrosoftAdLibrary, MS_HOST } from "../src/adlib/microsoft";
import { SourceError } from "../src/listener/sources/types";
import type { JsonTransport } from "../src/adlib/types";
import { MS_DETAIL, MS_LIST } from "./fixtures/adlib/microsoft";

type Call = { url: string; headers: Record<string, string> };

/** A fake transport over the fixtures: the list call returns MS_LIST, a detail call returns MS_DETAIL[id]. Records every call. */
function fake(over: Partial<{ list: unknown; status: number; fail: boolean }> = {}) {
  const calls: Call[] = [];
  const transport: JsonTransport = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (over.fail) throw new Error("socket hang up at https://adlibrary.api.bingads.microsoft.com/secret");
    if (over.status) return { status: over.status, json: async () => ({}) };
    const m = /\/Ads\/(\d+)\?/.exec(url);
    const body = m ? MS_DETAIL[m[1]!] : (over.list ?? MS_LIST);
    return { status: body ? 200 : 404, json: async () => body };
  };
  return { calls, transport };
}

const clock = () => {
  let t = 0;
  const sleeps: number[] = [];
  return { sleeps, now: () => t, sleep: async (ms: number) => { sleeps.push(ms); t += ms; } };
};

const q = { advertiser: "Lumen Example", regions: ["DE", "FR", "NL"], fromDate: "2026-01-01" };

describe("the Microsoft Ads Library adapter", () => {
  it("is the free, unauthenticated adlib:microsoft source on one fixed host", () => {
    const a = createMicrosoftAdLibrary({ transport: fake().transport });
    expect(a.id).toBe("adlib:microsoft");
    expect(a.library).toBe("microsoft");
    expect(a.paid).toBe(false);
    expect(MS_HOST).toBe("https://adlibrary.api.bingads.microsoft.com/api/v1/");
  });

  it("lists ads with encoded search text, EEA country codes and the start date, then asks for AdDetails one ad at a time", async () => {
    const f = fake();
    const c = clock();
    await createMicrosoftAdLibrary({ transport: f.transport, ...c, asOf: "2026-11-20" }).search(q);
    const list = new URL(f.calls[0]!.url);
    expect(list.origin + list.pathname).toBe(`${MS_HOST}Ads`);
    expect(list.searchParams.get("searchText")).toBe("Lumen Example");
    expect(list.searchParams.get("countryCodes")).toBe("DE,FR,NL");
    expect(list.searchParams.get("startDate")).toBe("2026-01-01");
    expect(f.calls.slice(1).map((x) => x.url)).toEqual(["9001", "9002", "9003"].map((id) => `${MS_HOST}Ads/${id}?$expand=AdDetails`));
    for (const call of f.calls) expect(Object.keys(call.headers).map((h) => h.toLowerCase())).not.toContain("authorization");
  });

  it("maps Title to hook, Description to offer, the AdDetails dates to run length, and keeps EEA countries only", async () => {
    const f = fake();
    const r = await createMicrosoftAdLibrary({ transport: f.transport, ...clock(), asOf: "2026-11-20" }).search(q);
    expect(r.ads[0]).toEqual({
      library: "microsoft", adId: "9001", advertiser: "Lumen Example", hook: "Sleep better tonight", offer: "Free 30-night trial, free returns",
      firstSeen: "2026-01-05", lastSeen: "2026-03-05", stillRunning: false, runDays: 60, region: ["DE", "FR"],
      sourceUrl: `${MS_HOST}Ads/9001`,
    });
  });

  it("an ad with no end date is still running, seen up to the as-of day", async () => {
    const r = await createMicrosoftAdLibrary({ transport: fake().transport, ...clock(), asOf: "2026-11-20" }).search(q);
    expect(r.ads[1]).toMatchObject({ adId: "9002", stillRunning: true, firstSeen: "2026-11-01", lastSeen: "2026-11-20", runDays: 20, region: ["NL"] });
  });

  it("drops an ad shown only outside the EEA and counts it, with numbers only", async () => {
    const r = await createMicrosoftAdLibrary({ transport: fake().transport, ...clock(), asOf: "2026-11-20" }).search(q);
    expect(r.ads.map((a) => a.adId)).toEqual(["9001", "9002"]);
    expect(r.counts).toEqual({ listed: 3, dropped_no_eea_region: 1, ads: 2 });
  });

  it("accepts a bare array as the list body and caps the detail calls at maxAds", async () => {
    const f = fake({ list: MS_LIST.value });
    const r = await createMicrosoftAdLibrary({ transport: f.transport, ...clock(), asOf: "2026-11-20", maxAds: 1 }).search(q);
    expect(f.calls).toHaveLength(2);
    expect(r.ads.map((a) => a.adId)).toEqual(["9001"]);
    expect(r.counts.capped).toBe(2);
  });

  it("spaces its calls by the minimum interval", async () => {
    const c = clock();
    await createMicrosoftAdLibrary({ transport: fake().transport, ...c, asOf: "2026-11-20", minIntervalMs: 1500 }).search(q);
    expect(c.sleeps).toEqual([1500, 1500, 1500]);
  });

  it("refuses a query for a region outside the EEA before any call", async () => {
    const f = fake();
    await expect(createMicrosoftAdLibrary({ transport: f.transport, ...clock() }).search({ advertiser: "Lumen", regions: ["US"] })).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
  });

  it("maps HTTP status to SourceError kinds, and a network failure to transient with no URL in the message", async () => {
    const kinds: Array<[number, string]> = [[401, "auth"], [403, "blocked"], [429, "blocked"], [404, "not_found"], [400, "bad_request"], [503, "transient"]];
    for (const [status, kind] of kinds) {
      const err = await createMicrosoftAdLibrary({ transport: fake({ status }).transport, ...clock() }).search(q).catch((e) => e);
      expect(err, String(status)).toBeInstanceOf(SourceError);
      expect(err.kind, String(status)).toBe(kind);
    }
    const err = await createMicrosoftAdLibrary({ transport: fake({ fail: true }).transport, ...clock() }).search(q).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe("transient");
    expect(err.message).not.toMatch(/https?:|secret/);
  });

  it("refuses a list body of the wrong shape as bad_request", async () => {
    const err = await createMicrosoftAdLibrary({ transport: fake({ list: { value: "nope" } }).transport, ...clock() }).search(q).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe("bad_request");
  });

  it("sends nothing when the signal is already aborted", async () => {
    const f = fake();
    const ctl = new AbortController();
    ctl.abort();
    const err = await createMicrosoftAdLibrary({ transport: f.transport, ...clock() }).search(q, { signal: ctl.signal }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe("transient");
    expect(f.calls).toHaveLength(0);
  });
});
