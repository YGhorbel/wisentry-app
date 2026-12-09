import { describe, expect, it } from "vitest";
import { createGoogleAdLibrary, GOOGLE_TABLE, type QueryRunner } from "../src/adlib/google";
import { BudgetRefused, SourceError } from "../src/listener/sources/types";
import { GOOGLE_ROWS } from "./fixtures/adlib/google";

type Run = { sql: string; params: Record<string, unknown> };
function runner(rows: unknown[] = GOOGLE_ROWS, fail = false) {
  const runs: Run[] = [];
  const runQuery: QueryRunner = async (sql, params) => {
    runs.push({ sql, params });
    if (fail) throw new Error("quota exceeded for project wisentry-secret at https://bigquery.googleapis.com/x");
    return rows;
  };
  return { runs, runQuery };
}
const yes = () => true;
const q = { advertiser: "Lumen Example", regions: ["DE", "FR", "NL"], fromDate: "2026-01-01" };

describe("the Google Ads Transparency Center adapter (BigQuery public dataset)", () => {
  it("is the paid adlib:google source", () => {
    const a = createGoogleAdLibrary({ runQuery: runner().runQuery, estimateUsd: 0.5 });
    expect(a).toMatchObject({ id: "adlib:google", library: "google", paid: true });
  });

  it("runs one parameterised query: the advertiser text and regions are parameters, never part of the SQL", async () => {
    const r = runner();
    await createGoogleAdLibrary({ runQuery: r.runQuery, estimateUsd: 0.5, maxRows: 40 }).search({ ...q, advertiser: "Lumen'; DROP TABLE x;--" }, { pay: yes });
    expect(r.runs).toHaveLength(1);
    const { sql, params } = r.runs[0]!;
    expect(sql).toContain(`\`${GOOGLE_TABLE}\``);
    expect(sql).toMatch(/@advertiser/);
    expect(sql).toMatch(/@regions/);
    expect(sql).toMatch(/@fromDate/);
    expect(sql).toMatch(/LIMIT @limit/);
    expect(sql).not.toMatch(/Lumen|DROP/);
    expect(params).toEqual({ advertiser: "Lumen'; DROP TABLE x;--", regions: ["DE", "FR", "NL"], fromDate: "2026-01-01", limit: 40 });
  });

  it("leaves the date clause out when there is no fromDate", async () => {
    const r = runner();
    await createGoogleAdLibrary({ runQuery: r.runQuery, estimateUsd: 0.5 }).search({ advertiser: "Lumen", regions: ["DE"] }, { pay: yes });
    expect(r.runs[0]!.sql).not.toMatch(/@fromDate/);
    expect(r.runs[0]!.params).not.toHaveProperty("fromDate");
  });

  it("maps a row to a record over its EEA regions only, with no creative text", async () => {
    const res = await createGoogleAdLibrary({ runQuery: runner().runQuery, estimateUsd: 0.5 }).search(q, { pay: yes });
    expect(res.ads).toEqual([{
      library: "google", adId: "CR0001", advertiser: "Lumen Example", hook: null, offer: null,
      firstSeen: "2026-03-20", lastSeen: "2026-05-10", stillRunning: false, runDays: 52, region: ["DE", "FR"],
      sourceUrl: "https://adstransparency.google.com/advertiser/AR0001/creative/CR0001",
    }]);
  });

  it("drops rows shown only outside the EEA, rows whose link is not on the Transparency Center and rows of the wrong shape, and counts them", async () => {
    const res = await createGoogleAdLibrary({ runQuery: runner().runQuery, estimateUsd: 0.5 }).search(q, { pay: yes });
    expect(res.counts).toEqual({ listed: 4, dropped_no_eea_region: 1, dropped_bad_shape: 2, ads: 1 });
  });

  it("quotes the call through pay first, and sends nothing when pay is missing or refuses", async () => {
    const quotes: Array<[number, string]> = [];
    const r = runner();
    const a = createGoogleAdLibrary({ runQuery: r.runQuery, estimateUsd: 0.5 });
    await a.search(q, { pay: (usd, op) => { quotes.push([usd, op]); return true; } });
    expect(quotes).toEqual([[0.5, "bigquery_query"]]);
    await expect(a.search(q, { pay: () => false })).rejects.toBeInstanceOf(BudgetRefused);
    await expect(a.search(q)).rejects.toBeInstanceOf(BudgetRefused);
    expect(r.runs).toHaveLength(1);
  });

  it("refuses a non-EEA query before quoting or querying", async () => {
    const r = runner();
    let quoted = 0;
    await expect(createGoogleAdLibrary({ runQuery: r.runQuery, estimateUsd: 0.5 }).search({ advertiser: "Lumen", regions: ["TR"] }, { pay: () => ++quoted > 0 })).rejects.toThrow();
    expect(quoted).toBe(0);
    expect(r.runs).toHaveLength(0);
  });

  it("turns a failed query into transient with no project, URL or text, and a non-array result into bad_request", async () => {
    const err = await createGoogleAdLibrary({ runQuery: runner([], true).runQuery, estimateUsd: 0.5 }).search(q, { pay: yes }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(err.kind).toBe("transient");
    expect(err.message).not.toMatch(/secret|https?:|quota/);
    const bad = await createGoogleAdLibrary({ runQuery: (async () => ({ rows: 1 })) as unknown as QueryRunner, estimateUsd: 0.5 }).search(q, { pay: yes }).catch((e) => e);
    expect(bad).toBeInstanceOf(SourceError);
    expect(bad.kind).toBe("bad_request");
  });

  it("sends nothing when the signal is already aborted", async () => {
    const r = runner();
    const ctl = new AbortController();
    ctl.abort();
    const err = await createGoogleAdLibrary({ runQuery: r.runQuery, estimateUsd: 0.5 }).search(q, { pay: yes, signal: ctl.signal }).catch((e) => e);
    expect(err).toBeInstanceOf(SourceError);
    expect(r.runs).toHaveLength(0);
  });

  it("needs a positive price quote to be built (no invented default)", () => {
    expect(() => createGoogleAdLibrary({ runQuery: runner().runQuery, estimateUsd: 0 })).toThrow();
  });
});
