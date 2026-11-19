import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Brief } from "../brief/schema";
import { INSIGHT_RUN_ID_RE } from "../insights/schema";
import type { EventStore } from "../feeds/events";
import type { PageWatchStore } from "../pagewatch/store";
import { buildDossier, buildExplorer, type DossierContext } from "./explorer";
import { FeedbackSchema, REPORT_ID_RE, SECTION_IDS, type Report, type SectionResult } from "./schema";
import type { ReportStore } from "./store";
import type { LedgerStore } from "../ledger/store";
import type { Entity } from "../visibility/types";

/**
 * The report routes. Identity comes only from the gateway (bearer token plus user and project headers); a body never names a project. A start returns
 * at once with the report id and the run goes on in the background: sections are saved as they finish, and `/events` (server-sent events) or a plain
 * GET shows them. No response carries anything but stored report rows, stored claims and quotes, and counts.
 */
const MAX_BODY_BYTES = 2 * 1024;
const STARTS_PER_MINUTE = 3;
const WRITES_PER_MINUTE = 30;
const POLL_MS = 1000;
const MAX_STREAM_MS = 10 * 60_000;
const StartBody = z.object({ insightRunIds: z.array(z.string().regex(INSIGHT_RUN_ID_RE)).min(1).max(6) }).strict();
const FeedbackBody = FeedbackSchema.omit({ reportId: true });

export type ReportRouteDeps = {
  reports: ReportStore; ledger: LedgerStore; briefs: { latest(projectId: string): Promise<Brief | null> };
  /** Starts the run for a report row that already exists. The default runs it in the background and logs a failure. */
  start: (a: { projectId: string; reportId: string; insightRunIds: string[] }) => Promise<void> | void;
  /** Money check before a run is created (P07). A refusal answers 409 with a plain message and no run, so nothing is spent. */
  admit?: (projectId: string) => Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
  /** The project's visibility entities, so a dossier carries the same key as the entity. Without it the key comes from the name. */
  entities?: (projectId: string) => Promise<Entity[]>;
  /** Read-only views for the dossier (only `recent` and `list` are called). Without one, its fields are left out. */
  events?: Pick<EventStore, "recent">;
  watches?: Pick<PageWatchStore, "list">;
  internalToken: string; now?: () => Date; pollMs?: number;
};

async function readJson(req: Request): Promise<unknown | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  if (size === 0) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

export const sectionEvent = (s: SectionResult): string => `event: section\ndata: ${JSON.stringify(s)}\n\n`;

export function createReportRoutes(deps: ReportRouteDeps) {
  const now = deps.now ?? (() => new Date());
  const hits = new Map<string, number[]>();
  const allowed = (key: string, max: number): boolean => {
    const t = now().getTime();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= max) { hits.set(key, recent); return false; }
    hits.set(key, [...recent, t]);
    return true;
  };
  type C = { req: { header(n: string): string | undefined; raw: Request; param(n: string): string | undefined }; json(b: unknown, status?: number): Response };
  const identity = (c: C) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const unavailable = (c: C, step: string, e: unknown) => { logFailure(step, e); return c.json({ error: "Unavailable" }, 503); };
  const own = async (c: C, id: { projectId: string }): Promise<Report | Response> => {
    const rid = c.req.param("id");
    if (!rid || !REPORT_ID_RE.test(rid)) return c.json({ error: "Not found" }, 404);
    const r = await deps.reports.getReport(id.projectId, rid);
    return r ?? c.json({ error: "Not found" }, 404);
  };
  const read = (step: string, f: (c: C, id: { projectId: string }, r: Report) => Promise<Response>) => async (c: C): Promise<Response> => {
    const id = identity(c);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    try { const r = await own(c, id); return r instanceof Response ? r : await f(c, id, r); } catch (e) { return unavailable(c, step, e); }
  };
  const summary = (r: Report) => ({ id: r.id, status: r.status, readthrough: r.readthrough, sections: r.sections, contradictions: r.contradictions, gaps: r.gaps, counts: r.counts, costUsd: r.costUsd, startedAt: r.startedAt, finishedAt: r.finishedAt });

  return [
    registerApiRoute("/reports", {
      method: "POST",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        if (!allowed(`start:${id.projectId}`, STARTS_PER_MINUTE)) return c.json({ error: "Too many requests" }, 429);
        const body = StartBody.safeParse(await readJson(c.req.raw));
        if (!body.success) return c.json({ error: "Invalid request" }, 400);
        try {
          const room = deps.admit ? await deps.admit(id.projectId) : { ok: true as const };
          if (!room.ok) return c.json({ error: room.reason, message: room.message }, 409);
          const reportId = await deps.reports.startReport({ projectId: id.projectId, insightRunIds: body.data.insightRunIds, now: now() });
          void Promise.resolve(deps.start({ projectId: id.projectId, reportId, insightRunIds: body.data.insightRunIds })).catch((e) => logFailure("report.start", e));
          return c.json({ started: true, reportId }, 202);
        } catch (e) { return unavailable(c, "report.start", e); }
      },
    }),
    registerApiRoute("/reports/:id", { method: "GET", handler: read("report.get", async (c, _id, r) => c.json(summary(r))) }),
    registerApiRoute("/reports/:id/evidence", {
      method: "GET",
      handler: read("report.evidence", async (c, id, r) => c.json({ claims: await buildExplorer(deps.ledger, id.projectId, r) })),
    }),
    registerApiRoute("/reports/:id/competitors", {
      method: "GET",
      handler: read("report.competitors", async (c, id, r) => {
        // Read-only: each dep is optional and a missing one leaves its fields out of the dossier.
        const today = now().toISOString().slice(0, 10);
        const since = new Date(now().getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
        const ctx: DossierContext = {
          today, projectId: id.projectId,
          ...(deps.entities ? { entities: await deps.entities(id.projectId) } : {}),
          ...(deps.events ? { events: await deps.events.recent(id.projectId, since) } : {}),
          ...(deps.watches ? { watches: await deps.watches.list(id.projectId) } : {}),
        };
        return c.json({ competitors: buildDossier(await deps.briefs.latest(id.projectId), await buildExplorer(deps.ledger, id.projectId, r), ctx) });
      }),
    }),
    registerApiRoute("/reports/:id/events", {
      method: "GET",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        const rid = c.req.param("id");
        if (!rid || !REPORT_ID_RE.test(rid) || !(await deps.reports.getReport(id.projectId, rid).catch(() => undefined))) return c.json({ error: "Not found" }, 404);
        const enc = new TextEncoder();
        const sent = new Set<string>();
        const signal = c.req.raw.signal;
        const stream = new ReadableStream<Uint8Array>({
          async start(ctrl) {
            const t0 = now().getTime();
            try {
              for (;;) {
                const r = await deps.reports.getReport(id.projectId, rid);
                if (!r) break;
                for (const s of r.sections) if (!sent.has(`${s.sectionId}:${JSON.stringify(s.sentences.map((x) => x.text))}`)) {
                  sent.add(`${s.sectionId}:${JSON.stringify(s.sentences.map((x) => x.text))}`);
                  ctrl.enqueue(enc.encode(sectionEvent(s)));
                }
                if (r.status !== "running") { ctrl.enqueue(enc.encode(`event: done\ndata: ${JSON.stringify({ status: r.status, readthrough: r.readthrough, contradictions: r.contradictions, gaps: r.gaps, counts: r.counts })}\n\n`)); break; }
                if (signal.aborted || now().getTime() - t0 > MAX_STREAM_MS) break;
                await new Promise((res) => setTimeout(res, deps.pollMs ?? POLL_MS));
              }
            } catch (e) { logFailure("report.events", e); }
            ctrl.close();
          },
        });
        return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
      },
    }),
    registerApiRoute("/reports/:id/feedback", {
      method: "POST",
      handler: async (c) => {
        const id = identity(c);
        if (!id) return c.json({ error: "Forbidden" }, 403);
        if (!allowed(`fb:${id.projectId}`, WRITES_PER_MINUTE)) return c.json({ error: "Too many requests" }, 429);
        const rid = c.req.param("id");
        const body = FeedbackBody.safeParse(await readJson(c.req.raw));
        if (!rid || !REPORT_ID_RE.test(rid) || !body.success) return c.json({ error: "Invalid request" }, 400);
        try {
          if (!(await deps.reports.getReport(id.projectId, rid))) return c.json({ error: "Not found" }, 404);
          await deps.reports.addFeedback(id.projectId, { reportId: rid, ...body.data });
          return c.json({ ok: true }, 201);
        } catch (e) { return unavailable(c, "report.feedback", e); }
      },
    }),
  ];
}
export { SECTION_IDS };
