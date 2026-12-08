import type pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRealListenerDeps, linkupAdapters } from "../src/listener/real";

const KEY = "lk_wiring_SECRET987654321";
const pool = {} as pg.Pool;

afterEach(() => vi.restoreAllMocks());

describe("Linkup wiring", () => {
  it("no LISTENER_SOURCES means no Linkup adapter and no output", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(linkupAdapters({ LINKUP_API_KEY: KEY }, () => new Date())).toEqual([]);
    expect(createRealListenerDeps({ pool, env: { LINKUP_API_KEY: KEY } })).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("linkup without a key prints one line and adds nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(linkupAdapters({ LISTENER_SOURCES: "linkup" }, () => new Date())).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toBe("LINKUP_API_KEY is not set: Linkup source off");
    expect(createRealListenerDeps({ pool, env: { LISTENER_SOURCES: "linkup", LINKUP_API_KEY: "  " } })).toBeUndefined();
  });

  it("linkup with a key gives four paid adapters, one per source type, and wires them into the Listener", () => {
    const list = linkupAdapters({ LISTENER_SOURCES: "linkup", LINKUP_API_KEY: KEY }, () => new Date());
    expect(list.map((a) => a.id)).toEqual(["linkup:forum", "linkup:community", "linkup:review", "linkup:news"]);
    expect(list.every((a) => a.paid)).toBe(true);
    const deps = createRealListenerDeps({ pool, env: { LISTENER_SOURCES: "linkup", LINKUP_API_KEY: KEY, LISTENER_MAX_USD: "0.2" } });
    expect(deps?.adapters).toHaveLength(4);
    expect(deps?.budget.maxUsd).toBe(0.2);
    expect(JSON.stringify(deps?.adapters)).not.toContain(KEY);
    expect(deps?.spend?.inbox).toBeDefined(); // H21: a run refused by a cap opens the cap inbox item
    expect(deps?.classes).toBeUndefined();
    const classes = async () => { throw new Error("unused"); };
    expect(createRealListenerDeps({ pool, classes, env: { LISTENER_SOURCES: "linkup", LINKUP_API_KEY: KEY } })?.classes).toBe(classes); // C3
  });

  it("LISTENER_SOURCES is a comma list; other names are ignored", () => {
    expect(linkupAdapters({ LISTENER_SOURCES: "replay, linkup", LINKUP_API_KEY: KEY }, () => new Date())).toHaveLength(4);
    expect(linkupAdapters({ LISTENER_SOURCES: "replay,other", LINKUP_API_KEY: KEY }, () => new Date())).toHaveLength(0);
  });
});
