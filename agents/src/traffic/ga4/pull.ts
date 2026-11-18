import { getAccessToken, type GscTransport } from "../../seo/gsc/auth";
import { AI_REFERRERS, type ReferrerEntry } from "../sources";
import type { ReferralRow } from "../classify";
import { GA4_SCOPE, loadGa4Config } from "./config";
import { dateWindow, mapRows, runReport } from "./client";
import type { Ga4Store } from "./store";

export type Ga4PullDeps = {
  projectId: string;
  env: Record<string, string | undefined>;
  readFile: (path: string) => string;
  transport: GscTransport;
  store: Ga4Store;
  /** Defaults to AI_REFERRERS, which is empty until a vendor page names a referrer. */
  referrers?: readonly ReferrerEntry[];
  now?: Date;
};

/**
 * Counts from GA4 are a lower bound: referrers can be stripped, and thresholding or the "(other)" row can hide rows.
 * The flags say whether Google reported either.
 */
export type Ga4PullResult =
  | { status: "no_referrer_list" }
  | { status: "not_configured"; reason: string }
  | { status: "error"; error: string }
  | { status: "ok"; startDate: string; endDate: string; rows: ReferralRow[]; lowerBound: true; subjectToThresholding: boolean; dataLossFromOtherRow: boolean };

/** Never throws. With an empty referrer list it does not read the key file or call Google. */
export async function pullGa4Referrals(d: Ga4PullDeps): Promise<Ga4PullResult> {
  const list = d.referrers ?? AI_REFERRERS;
  if (list.length === 0) return { status: "no_referrer_list" };
  const cfg = loadGa4Config(d.env, d.readFile);
  if (!cfg.configured) return { status: "not_configured", reason: cfg.reason };
  try {
    const w = dateWindow(d.now);
    const token = await getAccessToken(cfg.key, d.transport, d.now ? Math.floor(d.now.getTime() / 1000) : undefined, GA4_SCOPE);
    const rep = await runReport(d.transport, token, cfg.propertyId, w, list);
    const rows = mapRows(rep.rows, list);
    await d.store.replaceWindow(d.projectId, w.startDate, w.endDate, rows);
    return { status: "ok", ...w, rows, lowerBound: true, subjectToThresholding: rep.subjectToThresholding, dataLossFromOtherRow: rep.dataLossFromOtherRow };
  } catch (e) {
    // Client and token errors carry a status only; anything else (a store error) is reduced to a fixed text.
    const m = e instanceof Error ? e.message : "";
    return { status: "error", error: /^(Google token|GA4) /.test(m) ? m : "GA4 pull failed" };
  }
}
