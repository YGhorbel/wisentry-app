/**
 * Data contract for the Evidence Report page (brick 7). The founder builds the page; this file is only the shape the agents server returns
 * (`GET /api/report/:id`, `/evidence`, `/competitors`, and the `section` / `done` server-sent events of `/events`) plus a labelled SAMPLE.
 * Every sentence cites claim ids; counts in `facts` are made by code and shown beside the text, never inside it.
 */
export type ReportSectionId = "executive" | "audience" | "geography" | "demand_objections" | "experiments" | "evidence";
export type ReportSentence = { id: string; text: string; claimIds: string[] };
export type ReportFact = { label: string; value: number; claimId?: string };
/** A named gap: `reason` is an id from the registry (for example `section_not_available`, `insufficient_evidence`, `partially_supported`). */
export type ReportGap = { reason: string; claimId?: string; themeId?: string };
/**
 * One experiment (brick 10). `hypothesis.basis` is an observed sentence that cites verified claims; `hypothesis.change` is a SUGGESTION, not a finding.
 * The decision rule is made by code from a table of defaults (`source: "default"`): label it as a default, never as advice from the data.
 */
export type ReportExperiment = {
  id: string; hypothesis: { change: string; basis: ReportSentence };
  audienceClaimId: string; channel: string; metric: string;
  decisionRule: { metric: string; direction: "increase"; minPerArm: number; maxDays: number; minRelativeLiftPct: number; unit: string; source: "default"; text: string };
  claimIds: string[];
};
export type ReportSection = {
  sectionId: ReportSectionId; status: "ready" | "gap" | "failed";
  sentences: ReportSentence[]; facts: ReportFact[]; gaps: ReportGap[]; dropped: Record<string, number>;
  /** Only the experiments section carries these. `[]` or absent means none. */
  experiments?: ReportExperiment[];
};
export type ReportContradiction = { claimA: string; claimB: string; reason: string };
export type ReportView = {
  id: string; status: "running" | "done" | "failed"; readthrough: "applied" | "skipped" | "reverted" | "pending";
  sections: ReportSection[]; contradictions: ReportContradiction[]; gaps: ReportGap[]; counts: Record<string, number>;
  costUsd: number | null; startedAt: string; finishedAt?: string;
};
export type ExplorerEvidence = { id: string; quote: string; kind: string; sourceType: string; url?: string; publishedAt?: string; language?: string };
export type ExplorerClaim = {
  claimId: string; text: string; claimType: string; strength: string; kind: string; status: string; caveats: string[];
  sentences: Array<{ sectionId: string; sentenceId: string }>; evidence: ExplorerEvidence[]; sourceCount: number;
};
export type ReportFeedback = { sectionId: ReportSectionId; value: "up" | "down"; reason?: "wrong" | "unclear" | "not_useful" | "missing" };

/** Illustrative sample, labelled as such. Not real findings. */
export const SAMPLE_REPORT: ReportView & { sample: true } = {
  sample: true, id: "rpt_sample00000000000000", status: "done", readthrough: "applied", costUsd: null, startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:01:00.000Z",
  counts: {}, contradictions: [], gaps: [{ reason: "section_not_available" }],
  sections: [
    { sectionId: "audience", status: "ready", dropped: {}, gaps: [], facts: [{ label: "verified claims", value: 1 }], sentences: [{ id: "snt_sample0000000000000", text: "[SAMPLE] An example audience sentence that would cite a verified claim.", claimIds: ["clm_sample0000000000000"] }] },
    { sectionId: "geography", status: "gap", dropped: {}, sentences: [], facts: [], gaps: [{ reason: "section_not_available" }] },
    {
      sectionId: "experiments", status: "ready", dropped: {}, sentences: [], facts: [{ label: "experiments", value: 1 }], gaps: [{ reason: "fewer_experiments" }],
      experiments: [{
        id: "exp_sample0000000000000", hypothesis: { change: "[SAMPLE] Try an example change on the landing page.", basis: { id: "snt_sample0000000001", text: "[SAMPLE] An example observed sentence that would cite a verified claim.", claimIds: ["clm_sample0000000000000"] } },
        audienceClaimId: "clm_sample0000000000000", channel: "landing_page", metric: "signup_rate",
        decisionRule: { metric: "signup_rate", direction: "increase", minPerArm: 300, maxDays: 14, minRelativeLiftPct: 20, unit: "visitors", source: "default", text: "[SAMPLE] An example default decision rule." },
        claimIds: ["clm_sample0000000000000"],
      }],
    },
  ],
};

/**
 * One competitor in `GET /api/report/:id/competitors` (response `{ competitors: CompetitorDossier[] }`). Read-only: every field is a stored claim or a count made by code.
 * `key` is the competitor's visibility entity key. `entityId`, `domains`, `events` and `pageWatches` are left out when the server holds no entity or store for them;
 * a competitor with no matching entity has no `entityId` and zero counts.
 */
export type CompetitorDossier = {
  competitor: string; key: string;
  claims: Array<{ claimId: string; text: string; claimType: string; sourceCount: number }>; evidenceQuotes: number;
  entityId?: string; domains?: string[];
  events?: { last30d: number; byKind: Record<string, number>; lastDay?: string };
  pageWatches?: { total: number; active: number; lastCheckedAt?: string };
};
export type CompetitorsView = { competitors: CompetitorDossier[] };

/** Illustrative sample, labelled as such. Not real findings. */
export const SAMPLE_COMPETITORS: CompetitorsView & { sample: true } = {
  sample: true,
  competitors: [
    {
      competitor: "[SAMPLE] Example Competitor", key: "example-competitor.example", entityId: "ent_sample0000000000000", domains: ["example-competitor.example"],
      claims: [{ claimId: "clm_sample0000000000000", text: "[SAMPLE] An example claim that names the competitor.", claimType: "objection", sourceCount: 2 }], evidenceQuotes: 2,
      events: { last30d: 2, byKind: { page_change: 1, funding: 1 }, lastDay: "2026-01-01" },
      pageWatches: { total: 2, active: 1, lastCheckedAt: "2026-01-01T00:00:00.000Z" },
    },
    {
      competitor: "[SAMPLE] Unmatched Competitor", key: "unmatched-competitor", claims: [], evidenceQuotes: 0, domains: [],
      events: { last30d: 0, byKind: {} }, pageWatches: { total: 0, active: 0 },
    },
  ],
};
