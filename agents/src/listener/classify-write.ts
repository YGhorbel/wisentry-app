import { embedPending } from "../ledger/embed";
import { logFailure } from "../brief/log";
import { isViral } from "./dedup";
import { buildClassifierPrompt, cacheKey, fitHash } from "./classifier";
import type { ClassifierOutput, Post, Signal } from "./post";
import { bump, type ListenerDeps, type RunState } from "./state";

/** Classify every stored post that has no signal yet, then write signal and evidence, then embed through embedPending. */
const MAX_POSTS_PER_RUN = 500;
const OUTPUT_CAP = 600;

async function writeSignal(deps: ListenerDeps, st: RunState, post: Post, text: string, out: ClassifierOutput, key: string, model: string): Promise<void> {
  let evidenceId: string | undefined;
  const quote = out.quote.trim();
  if (out.fit && out.label !== "other" && quote) {
    if (text.includes(quote) && post.ledgerSourceId) {
      const ev = await deps.ledger.addEvidence({
        projectId: st.projectId, sourceId: post.ledgerSourceId, quote, kind: "observed", confidence: out.intentStrength === "high" ? 0.6 : 0.4,
      });
      evidenceId = ev.id;
      bump(st, "evidence");
    } else bump(st, "quoteNotInPost"); // a quote that is not a real span is never turned into evidence
  }
  const signal: Signal = { projectId: st.projectId, postId: post.id, label: out.label, intentStrength: out.intentStrength, fit: out.fit, reason: out.reason.slice(0, 200), model, cacheKey: key, evidenceId };
  await deps.store.saveSignal(signal);
}

export async function classifyAndWrite(deps: ListenerDeps, st: RunState): Promise<void> {
  if (st.stop === "source_auth" || st.stop === "source_payment") return; // run already cancelled
  const posts = await deps.store.unclassifiedPosts(st.projectId, MAX_POSTS_PER_RUN);
  const fh = fitHash(st.fit);
  const sources = await deps.ledger.getSources(st.projectId, posts.flatMap((p) => (p.ledgerSourceId ? [p.ledgerSourceId] : [])));
  for (const post of posts) {
    const text = post.ledgerSourceId ? sources.get(post.ledgerSourceId)?.text : undefined;
    if (text === undefined) { bump(st, "missingSource"); continue; }
    const key = cacheKey(post.textHash, fh, deps.classifierModel);

    if (isViral({ engagement: post.engagement, communitiesSeen: 1 })) {
      await deps.store.saveSignal({ projectId: st.projectId, postId: post.id, label: "other", intentStrength: "none", fit: false, reason: "filtered: viral", model: "rule:viral", cacheKey: "-" });
      bump(st, "viralSkipped");
      continue;
    }
    const cached = await deps.store.getCached(st.projectId, key);
    if (cached) { bump(st, "cached"); await writeSignal(deps, st, post, text, cached, key, deps.classifierModel); continue; }

    const body = text.slice(text.indexOf("\n") + 1);
    const estIn = Math.ceil(buildClassifierPrompt({ title: post.title, text: body }, st.fit).length / 4);
    if (!st.budget.quote("model", { inputTokens: estIn, outputTokens: OUTPUT_CAP })) { st.stop = "budget"; break; }
    const res = await deps.classify({ title: post.title, text: body }, st.fit);
    if (res.kind === "blocked" && !res.usage) { bump(st, "injectionBlocked"); await deps.store.saveSignal({ projectId: st.projectId, postId: post.id, label: "other", intentStrength: "none", fit: false, reason: "filtered: injection_suspected", model: "rule:injection", cacheKey: "-" }); continue; } // stopped before any model call: nothing spent
    // Hosted free plans may report no usage (finding 17): fall back to the estimate so the run record is never silently zero.
    const used = res.usage && (res.usage.inputTokens > 0 || res.usage.outputTokens > 0) ? res.usage : { inputTokens: estIn, outputTokens: res.kind === "ok" ? 80 : 0 };
    st.budget.spend("model", used);

    if (res.kind === "ok") {
      await deps.store.putCached(st.projectId, key, deps.classifierModel, res.out);
      bump(st, "classified");
      await writeSignal(deps, st, post, text, res.out, key, deps.classifierModel);
    } else if (res.kind === "blocked") {
      bump(st, "injectionBlocked");
      await deps.store.saveSignal({ projectId: st.projectId, postId: post.id, label: "other", intentStrength: "none", fit: false, reason: "filtered: injection_suspected", model: "rule:injection", cacheKey: "-" });
    } else {
      bump(st, res.kind === "fallback" ? "classifyFallback" : "classifyError"); // no signal: the next run retries this post
    }
  }
  await embedStep(deps, st);
}

/** embedPending is global (finding 44), so it only runs when every pending row belongs to this project: never spend on another project's rows. */
async function embedStep(deps: ListenerDeps, st: RunState): Promise<void> {
  if (!deps.embedder || !deps.embedModel) { bump(st, "embedSkipped"); return; }
  const pending = await deps.ledger.pendingEmbeddings(st.budget.caps.maxEmbedTexts + 1);
  if (pending.length === 0) return;
  if (pending.some((p) => p.projectId !== st.projectId)) { bump(st, "embedSkippedForeignPending"); return; }
  if (!st.budget.quote("embed", { n: pending.length })) { bump(st, "embedSkippedBudget"); return; }
  try {
    const { embedded } = await embedPending(deps.ledger, deps.embedder, { model: deps.embedModel, limit: pending.length });
    st.budget.spend("embed", { n: embedded });
    bump(st, "embedded", embedded);
  } catch (e) {
    logFailure("listener.embed", e);
    bump(st, "embedFailed"); // rows stay pending; the next run retries
  }
}
