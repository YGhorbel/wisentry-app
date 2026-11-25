/** Fixtures for the founder chat step 5 `data-answer` part. Fixed data only, no model. */
export const ev = (n: number) => `ev_${String(n).padStart(20, "0")}`;
export const clm = (n: number) => `clm_${String(n).padStart(20, "0")}`;

type Evidence = { id: string; quote: string; source: string; date?: string; href?: string };
type Gap = { kind: string; topicId: string; claimId?: string };
type Claim = { id: string; type: string; kind: string; strength: string; status: string; evidenceIds: string[]; text: string };

/** A partial answer: one verified claim with two quotes, one gap. The claim text is a marker that must stay hidden by default. */
export const goodPart = () => ({
  type: "data-answer" as const,
  id: "answer_1",
  data: {
    claims: [
      { id: clm(1), type: "demand", kind: "observed", strength: "strong", status: "verified", evidenceIds: [ev(1), ev(2)], text: "MODEL-TEXT one" },
    ] as Claim[],
    evidence: [
      { id: ev(1), quote: "I switched from spreadsheets", source: "reddit.com", date: "2026-11-03", href: "https://www.reddit.com/r/x/1" },
      { id: ev(2), quote: "The free tier is enough", source: "forum.example" },
    ] as Evidence[],
    gaps: [{ kind: "not_known_yet", topicId: "revenue" }] as Gap[],
    coverage: { drafted: 2, kept: 1, dropped: 1, ratio: 0.5 },
  } as { claims: Claim[]; evidence: Evidence[]; gaps: Gap[]; abstained?: string; coverage: { drafted: number; kept: number; dropped: number; ratio: number } },
});
