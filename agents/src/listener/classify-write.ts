import { admitEvidence } from "../ledger/admit";
import { embedPending } from "../ledger/embed";
import { logFailure } from "../brief/log";
import { isViral } from "./dedup";
import { buildClassifierPrompt, cacheKey, fitHash } from "./classifier";
import type { ClassifierOutput, Post, Signal } from "./post";
import { bump, holdLease, type ListenerDeps, type RunState } from "./state";

/** Classify every stored post that has no signal yet, then write signal and evidence, then embed through embedPending. */
const MAX_POSTS_PER_RUN = 500;
const OUTPUT_CAP = 600;
/** A quote shorter than this is not a signal ("I" is a span of almost any post). */
export const MIN_QUOTE_CHARS = 8;

async function writeSignal(deps: ListenerDeps, st: RunState, post: Post, text: string, out: ClassifierOutput, key: string, model: string): Promise<void> {
  let evidenceId: string | undefined;
  const quote = out.quote.trim();
  if (out.fit && out.label !== "other" && quote) {
    if (!post.ledgerSourceId) bump(st, "missingSource");
    else {
      // P3: the one admission path. Not a real span, or too short to mean anything: never turned into evidence.
      const r = await admitEvidence(deps.ledger, { projectId: st.projectId, sourceId: post.ledgerSourceId, text, minQuoteChars: MIN_QUOTE_CHARS, quotes: [{ quote, kind: "observed", confidence: out.intentStrength === "high" ? 0.6 : 0.4 }] });
      if (r.evidence[0]) { evidenceId = r.evidence[0].record.id; bump(st, "evidence"); } else bump(st, "quoteNotInPost");
    }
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
    if (!(await holdLease(deps, st))) return;
    try {
      if (!(await one(deps, st, post, sources, fh))) break;
    } catch (e) {
      logFailure("listener.classify.post", e); // a store or model throw on one post must not lose the run's record
      bump(st, "classifyError");
      await deps.store.noteClassifyFailure(st.projectId, post.id).catch(() => undefined);
    }
  }
  await embedStep(deps, st);
}

/** One post. Returns false when the run must stop (budget). */
async function one(deps: ListenerDeps, st: RunState, post: Post, sources: Map<string, { text: string }>, fh: string): Promise<boolean> {
  {
    const text = post.ledgerSourceId ? sources.get(post.ledgerSourceId)?.text : undefined;
    if (text === undefined) { bump(st, "missingSource"); await deps.store.noteClassifyFailure(st.projectId, post.id); return true; }
    const key = cacheKey(post.textHash, fh, deps.classifierModel);

    if (isViral({ engagement: post.engagement, communitiesSeen: 1 })) {
      await deps.store.saveSignal({ projectId: st.projectId, postId: post.id, label: "other", intentStrength: "none", fit: false, reason: "filtered: viral", model: "rule:viral", cacheKey: "-" });
      bump(st, "viralSkipped");
      return true;
    }
    const cached = await deps.store.getCached(st.projectId, key);
    if (cached) { bump(st, "cached"); await writeSignal(deps, st, post, text, cached, key, deps.classifierModel); return true; }

    const body = text.slice(text.indexOf("\n") + 1);
    const estIn = Math.ceil(buildClassifierPrompt({ title: post.title, text: body }, st.fit).length / 4);
    if (!st.budget.quote("model", { inputTokens: estIn, outputTokens: OUTPUT_CAP })) { st.stop = "budget"; return false; }
    const res = await deps.classify({ title: post.title, text: body }, st.fit);
    if (res.kind === "blocked" && !res.usage) { bump(st, "injectionBlocked"); await deps.store.saveSignal({ projectId: st.projectId, postId: post.id, label: "other", intentStrength: "none", fit: false, reason: "filtered: injection_suspected", model: "rule:injection", cacheKey: "-" }); return true; } // stopped before any model call: nothing spent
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
      bump(st, res.kind === "fallback" ? "classifyFallback" : "classifyError"); // no signal: the next run retries, up to MAX_CLASSIFY_ATTEMPTS
      await deps.store.noteClassifyFailure(st.projectId, post.id);
    }
  }
  return true;
}

/** Embeds this project's pending evidence only: embedPending is scoped by project, so another project's backlog never blocks or bills this run. */
async function embedStep(deps: ListenerDeps, st: RunState): Promise<void> {
  if (!deps.embedder) { bump(st, "embedSkipped"); return; }
  // Pending in the embedder's own space: rows stored by another embedder are re-embedded, never mixed (the space is stored with each vector).
  const pending = await deps.ledger.pendingEmbeddings(st.budget.caps.maxEmbedTexts + 1, st.projectId, deps.embedder.space);
  if (pending.length === 0) return;
  const n = Math.min(pending.length, st.budget.caps.maxEmbedTexts);
  if (!st.budget.quote("embed", { n })) { bump(st, "embedSkippedBudget"); return; }
  try {
    const { embedded } = await embedPending(deps.ledger, deps.embedder, { limit: n, projectId: st.projectId });
    st.budget.spend("embed", { n: embedded });
    bump(st, "embedded", embedded);
    if (pending.length > n) bump(st, "embedBacklog", pending.length - n); // the rest is embedded by the next run
  } catch (e) {
    logFailure("listener.embed", e);
    bump(st, "embedFailed"); // rows stay pending; the next run retries
  }
}
