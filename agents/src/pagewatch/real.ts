import type pg from "pg";
import { fetchPage } from "../brief/fetch";
import { dnsLookup, nodeTransport, USER_AGENT } from "../brief/transport";
import { pgEventStore } from "../feeds/events";
import { pgLeases } from "../lease";
import { pgLedgerStore } from "../ledger/store";
import { pgVisStore } from "../visibility/store-pg";
import type { PageWatchDeps } from "./run";
import { pgPageWatchStore } from "./store";

/** Production wiring. The only network client is the existing static `fetchPage` (robots.txt, SSRF checks, size and time caps); no render fetcher. */
export function createPageWatchDeps(pool: pg.Pool): PageWatchDeps {
  const vis = pgVisStore(pool);
  return {
    store: pgPageWatchStore(pool), ledger: pgLedgerStore(pool), events: pgEventStore(pool), leases: pgLeases(pool),
    fetchPage: (url) => fetchPage(url, { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT }),
    entities: (p) => vis.listEntities(p), clock: () => new Date(),
  };
}
