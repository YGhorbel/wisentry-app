import { describe, expect, it } from "vitest";
import { ADLIB_LIVE_WIRED, adLibrariesWanted, adLibraryConfigured } from "../src/adlib/config";
import { AD_LIBRARIES } from "../src/adlib/types";
import { buildRegistry, loadRegistry } from "../src/registry";

const entries = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const adlib = (lib: string) => entries.find((e) => e.id === `adlib:${lib}`)!;
const full = { ADLIB_SOURCES: "google, meta,microsoft", META_AD_LIBRARY_TOKEN: "t", ADLIB_GOOGLE_BQ_PROJECT: "p" };

describe("ad-library config", () => {
  it("reads the opt-in list, ignoring unknown names and case", () => {
    expect(adLibrariesWanted({})).toEqual([]);
    expect(adLibrariesWanted({ ADLIB_SOURCES: " Microsoft, tiktok ,meta" })).toEqual(["meta", "microsoft"]);
  });

  it("Microsoft needs only to be listed; Meta also needs the token; Google also needs the BigQuery project", () => {
    expect(adLibraryConfigured("microsoft", { ADLIB_SOURCES: "microsoft" })).toBe(true);
    expect(adLibraryConfigured("microsoft", {})).toBe(false);
    expect(adLibraryConfigured("meta", { ADLIB_SOURCES: "meta" })).toBe(false);
    expect(adLibraryConfigured("meta", { ADLIB_SOURCES: "meta", META_AD_LIBRARY_TOKEN: " " })).toBe(false);
    expect(adLibraryConfigured("meta", { ADLIB_SOURCES: "meta", META_AD_LIBRARY_TOKEN: "t" })).toBe(true);
    expect(adLibraryConfigured("google", { ADLIB_SOURCES: "google" })).toBe(false);
    expect(adLibraryConfigured("google", { ADLIB_SOURCES: "google", ADLIB_GOOGLE_BQ_PROJECT: "p" })).toBe(true);
  });

  it("no live transport is wired yet", () => {
    expect(ADLIB_LIVE_WIRED).toBe(false);
  });
});

describe("ad-library registry entries (queue 6)", () => {
  it("lists one source per library, internal_test_only, for every class", () => {
    for (const lib of AD_LIBRARIES) {
      expect(adlib(lib), lib).toMatchObject({ kind: "source", access: "read", terms: "internal_test_only", classes: "all" });
      expect(adlib(lib).termsCheckedOn, lib).toBeUndefined();
      expect(adlib(lib).note!.length, lib).toBeLessThanOrEqual(200);
    }
  });

  it("declares what each one reads, where and with which env names", () => {
    expect(adlib("microsoft")).toMatchObject({ risk: ["read_public", "read_untrusted_text"], hosts: ["adlibrary.api.bingads.microsoft.com"], envNames: ["ADLIB_SOURCES"] });
    expect(adlib("meta")).toMatchObject({ risk: ["read_public", "read_untrusted_text"], hosts: [], envNames: ["ADLIB_SOURCES", "META_AD_LIBRARY_TOKEN"] });
    expect(adlib("google")).toMatchObject({ risk: ["read_public", "read_untrusted_text", "paid_call"], hosts: ["bigquery.googleapis.com"], envNames: ["ADLIB_SOURCES", "ADLIB_GOOGLE_BQ_PROJECT"] });
  });

  it("Meta names no host, and says why: the Graph host is on the R5 list", () => {
    expect(adlib("meta").note).toMatch(/graph\.facebook\.com/);
    expect(adlib("meta").note).toMatch(/R5/);
  });

  it("never runs in customer runs; the paid Google route never runs in dev runs", () => {
    expect(adlib("microsoft").runTypes).toEqual(["dev", "internal_test"]);
    expect(adlib("meta").runTypes).toEqual(["dev", "internal_test"]);
    expect(adlib("google").runTypes).toEqual(["internal_test"]);
  });

  it("is off in every env, even fully configured, while no live transport is wired", () => {
    for (const env of [{}, full, { ...full, DEPLOY_ENV: "development" }, { ...full, DEPLOY_ENV: "production" }]) {
      for (const lib of AD_LIBRARIES) expect(adlib(lib).enabled(env), `${lib} ${JSON.stringify(env)}`).toBe(false);
    }
  });

  it("passes the boot check", () => {
    expect(() => loadRegistry({})).not.toThrow();
    expect(() => loadRegistry(full)).not.toThrow();
  });
});
