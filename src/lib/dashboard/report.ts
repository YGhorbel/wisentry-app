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
export type ReportSection = {
  sectionId: ReportSectionId; status: "ready" | "gap" | "failed";
  sentences: ReportSentence[]; facts: ReportFact[]; gaps: ReportGap[]; dropped: Record<string, number>;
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
    { sectionId: "experiments", status: "gap", dropped: {}, sentences: [], facts: [], gaps: [{ reason: "section_not_available" }] },
  ],
};
