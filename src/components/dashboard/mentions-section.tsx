"use client";

import { useMemo } from "react";
import { ANSWERS, type Answer } from "@/lib/dashboard/content";
import { BRAND, PROMPTS, snapshot } from "@/lib/dashboard/data";
import { STUB_MODEL_VERSION, TEST_ANSWER_LABEL } from "@/lib/dashboard/sections";
import { shareOfVoiceEntries } from "@/lib/dashboard/share-of-voice";
import type { AnswersView, MentionsView, Sourced } from "@/lib/dashboard/source/types";
import { promptVisibilityRows, visibilityTotals } from "@/lib/dashboard/visibility";
import { Badge } from "@/components/shadcn/badge";
import { Panel } from "./chrome";
import { EngineLabel } from "./engine-answer";
import { SectionFrame } from "./section-frame";
import { ShareView } from "./share-view";
import { SourcedState } from "./sourced-state";
import { VisibilityView } from "./visibility-view";

const SAMPLE_ANSWERS: Sourced<AnswersView> = { status: "ok", mode: "sample", isSample: true, asOf: new Date(0).toISOString(), data: { answers: ANSWERS } };

/** Shown when the page passes no `mentions` (no server load): the built-in sample, labelled SAMPLE. */
function sampleMentions(): Sourced<MentionsView> {
  const promptRows = promptVisibilityRows(30, "all");
  const { entries, total } = shareOfVoiceEntries(30, "all");
  const data = { snapshot: snapshot(30, "all"), promptRows, totals: visibilityTotals(30, promptRows), share: { entries, total }, prompts: PROMPTS };
  return { status: "ok", mode: "sample", isSample: true, asOf: new Date(0).toISOString(), data };
}

/** `labelStub` is set for live answers only: an answer from the dev stub then carries a visible test label. */
function RunRows({ rows, labelStub }: { rows: Answer[]; labelStub: boolean }) {
  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No mention runs for this prompt.</p>;
  return rows.map((answer) => (
    <Panel key={answer.id}>
      <div data-answer={answer.id} className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <EngineLabel model={answer.model} nameClassName="text-sm font-medium" />
          {labelStub && answer.modelVersion === STUB_MODEL_VERSION ? <Badge variant="outline">{TEST_ANSWER_LABEL}</Badge> : null}
        </span>
        <span className="text-xs capitalize text-muted-foreground">{answer.sentiment}</span>
      </div>
      <p className="mt-2 text-sm leading-relaxed">{answer.text}</p>
    </Panel>
  ));
}

/** The answers that name the brand for one prompt: the loaded answers (live or sample), or their empty or error state. */
export function MentionRuns({ promptId, answers = SAMPLE_ANSWERS, brandName = null }: { promptId: string; answers?: Sourced<AnswersView>; brandName?: string | null }) {
  const isSample = answers.status === "ok" && answers.isSample;
  return (
    <SourcedState value={answers}>
      {(data) => (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {isSample
              ? `Sample mention runs for this prompt — answers that name ${BRAND.name}.`
              : `Mention runs for this prompt${brandName ? ` — answers that name ${brandName}` : ""}.`}
          </p>
          <RunRows rows={data.answers.filter((a) => a.promptId === promptId)} labelStub={!isSample} />
        </div>
      )}
    </SourcedState>
  );
}

/**
 * `mentions` and `answers` come from the server load. Live data feeds every tab; sample mode draws the sample for the
 * chosen filters, as before. Without a load the section shows its built-in sample, labelled SAMPLE.
 */
export function MentionsSection({ mentions, answers = SAMPLE_ANSWERS }: { mentions?: Sourced<MentionsView>; answers?: Sourced<AnswersView> } = {}) {
  const value = useMemo(() => mentions ?? sampleMentions(), [mentions]);
  const live = value.status === "ok" && !value.isSample ? value.data : undefined;
  const brandName = live?.snapshot.companies.find((c) => c.isBrand)?.name ?? null;

  return (
    <SectionFrame section="mentions" isSample={!live} {...(live ? { prompts: live.prompts } : {})}>
      {({ tab, promptId }) => {
        if (tab === "runs" && promptId) return <MentionRuns promptId={promptId} answers={answers} brandName={brandName} />;
        return (
          <SourcedState value={value}>
            {() =>
              tab === "share" ? (
                <ShareView embedded={true} promptId={promptId} isSample={!live} {...(live ? { live } : {})} />
              ) : (
                <VisibilityView embedded={true} promptId={promptId} isSample={!live} brand={brandName} {...(live ? { live } : {})} />
              )
            }
          </SourcedState>
        );
      }}
    </SectionFrame>
  );
}
