"use client";

import { ABSTAIN_COPY, ABSTAIN_NO_CLAIMS, answerViewOf, type AnswerData, type GapTopic } from "@/lib/studio/chat-answer";
import type { InboxItem } from "@/lib/dashboard/inbox";
import { ClaimList } from "./ClaimList";
import { GapBlock } from "./GapBlock";

/** `inbox` lets each gap row show its request state (Q3, #265). */
type Props = { data: AnswerData; onAskTeam?: (topicId: GapTopic) => void; inbox?: readonly InboxItem[] };

/**
 * A checked step 5 answer, whole (founder chat step 5): answered (claims), partial (claims, then what we don't know yet) or abstained
 * (a fixed reason, then the gaps). Every line is ours except claim text, which `ClaimList` keeps behind the D8.6 flag.
 */
export function AnswerBlock({ data, onAskTeam, inbox }: Props) {
  const view = answerViewOf(data);
  const box = "flex min-w-0 flex-col gap-3 text-sm text-(--app-text)";
  if (view === "abstained") {
    return (
      <div className={box}>
        <p className="font-medium">I can&apos;t answer this from your evidence yet.</p>
        <p className="text-(--app-text-muted)">{data.abstained ? ABSTAIN_COPY[data.abstained] : ABSTAIN_NO_CLAIMS}</p>
        <GapBlock gaps={data.gaps} onAskTeam={onAskTeam} inbox={inbox} />
      </div>
    );
  }
  return (
    <div className={box}>
      {view === "partial" ? <p className="font-medium">I can answer part of this.</p> : null}
      <ClaimList claims={data.claims} evidence={data.evidence} dropped={data.coverage.dropped} />
      <GapBlock gaps={data.gaps} onAskTeam={onAskTeam} inbox={inbox} />
    </div>
  );
}
