import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Leases } from "../../lease";
import type { GscTransport } from "../../seo/gsc/auth";
import { dateWindow } from "./client";
import { loadGa4Config } from "./config";
import { pullGa4Referrals, type Ga4PullResult } from "./pull";
import type { Ga4Store } from "./store";

export const GA4_LEASE = "ga4Pull";
const LEASE_TTL_MS = 10 * 60_000;

const input = z.object({ projectId: z.string().min(1).max(200) });
export type RunGa4Input = z.input<typeof input>;

export type Ga4RunDeps = {
  env: Record<string, string | undefined>;
  readFile: (path: string) => string;
  transport: GscTransport;
  store: Ga4Store;
  leases: Leases;
  clock?: () => Date;
};
export type Ga4RunResult = Ga4PullResult | { status: "skipped"; reason: string } | { status: "busy" };

/**
 * One scheduled GA4 referral pull for one project. With no key or property it returns "not_configured" before taking a lease or
 * making a call; a second fire in the same UTC day for the same window is a no-op; a held lease means another run is working.
 * Never throws, and its results hold no key, path, token or response body.
 */
export async function runGa4Pull(deps: Ga4RunDeps, raw: RunGa4Input): Promise<Ga4RunResult> {
  const cfg = loadGa4Config(deps.env, deps.readFile);
  if (!cfg.configured) return { status: "not_configured", reason: cfg.reason };
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { status: "error", error: "Invalid GA4 pull request" };
  const { projectId } = parsed.data;
  const now = (deps.clock ?? (() => new Date()))();
  const holder = `ga4_${randomUUID()}`;
  try {
    if (!(await deps.leases.acquire(projectId, GA4_LEASE, holder, LEASE_TTL_MS, now))) return { status: "busy" };
  } catch {
    return { status: "error", error: "Could not take the GA4 lease" };
  }
  try {
    const w = dateWindow(now);
    const last = await deps.store.lastPull(projectId);
    if (last && last.startDate === w.startDate && last.endDate === w.endDate && last.pulledAt.slice(0, 10) === now.toISOString().slice(0, 10)) {
      return { status: "skipped", reason: "already pulled today" };
    }
    const out = await pullGa4Referrals({ projectId, env: deps.env, readFile: deps.readFile, transport: deps.transport, store: deps.store, now });
    if (out.status === "ok") await deps.store.recordPull(projectId, out.startDate, out.endDate, now.toISOString());
    return out;
  } catch {
    return { status: "error", error: "GA4 run failed" };
  } finally {
    await deps.leases.release(projectId, GA4_LEASE, holder).catch(() => undefined);
  }
}
