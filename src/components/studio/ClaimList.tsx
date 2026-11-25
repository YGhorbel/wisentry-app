"use client";

import { useId, useState } from "react";
import { claimLine, showClaimText, type AnswerClaim, type AnswerEvidence } from "@/lib/studio/chat-answer";
import { evidenceType } from "@/lib/studio/claim-labels";
import { EvidenceTypeLabel } from "./ClaimLabel";
import { EvidenceChip } from "./EvidenceChip";

type Props = {
  claims: readonly AnswerClaim[];
  evidence: readonly AnswerEvidence[];
  /** Claims the Verifier dropped, which became gaps. */
  dropped?: number;
};

/** One evidence row: the ledger id, and the quote chip when the id resolved. */
function EvidenceRow({ id, ev }: { id: string; ev?: AnswerEvidence }) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="font-mono text-xs text-(--app-text-muted)">{id}</span>
      {ev ? <EvidenceChip quote={ev.quote} source={ev.source} date={ev.date} href={ev.href} /> : null}
    </li>
  );
}

function ClaimItem({ claim, n, byId }: { claim: AnswerClaim; n: number; byId: Map<string, AnswerEvidence> }) {
  const [open, setOpen] = useState(false);
  const restId = useId();
  const [first, ...rest] = claim.evidenceIds;
  const showText = showClaimText();
  return (
    <li aria-label={`Claim ${n}`} className="flex min-w-0 flex-col gap-2 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <EvidenceTypeLabel type={evidenceType({ kind: claim.kind, evidenceCount: claim.evidenceIds.length })} />
        {/* Plain text only: model-written text behind the D8.6 flag, else our fixed line. */}
        <p className="min-w-0 break-words text-(--app-text)">{showText ? claim.text : claimLine(claim)}</p>
      </div>
      <ul aria-label="Evidence" className="m-0 flex list-none flex-col gap-1.5 p-0">
        {first ? <EvidenceRow id={first} ev={byId.get(first)} /> : null}
      </ul>
      {rest.length > 0 ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={restId}
            onClick={() => setOpen((v) => !v)}
            className="min-h-11 w-fit cursor-pointer bg-transparent p-0 text-left text-sm text-link underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus) sm:min-h-8"
          >
            {`+${rest.length} more ${rest.length === 1 ? "source" : "sources"}`}
          </button>
          <ul id={restId} hidden={!open} className="m-0 flex list-none flex-col gap-1.5 p-0">
            {open ? rest.map((id) => <EvidenceRow key={id} id={id} ev={byId.get(id)} />) : null}
          </ul>
        </>
      ) : null}
    </li>
  );
}

/**
 * The claims of a step 5 answer, each with its evidence type and evidence ids (founder chat step 5). The first quote shows; the rest sit
 * behind a disclosure. A claim's own text renders only behind the D8.6 flag, and never as markup.
 */
export function ClaimList({ claims, evidence, dropped = 0 }: Props) {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  return (
    <>
      <ol aria-label="Answer, claim by claim" className="m-0 flex list-none flex-col gap-4 p-0">
        {claims.map((c, i) => (
          <ClaimItem key={c.id} claim={c} n={i + 1} byId={byId} />
        ))}
      </ol>
      {dropped > 0 ? (
        <p className="mt-3 text-xs text-(--app-text-muted)">
          {`${dropped} ${dropped === 1 ? "part" : "parts"} moved to What we don't know yet`}
        </p>
      ) : null}
    </>
  );
}
