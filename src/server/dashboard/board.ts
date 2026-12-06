import "server-only";
import type { ModelFilter, RangeDays } from "@/lib/dashboard/data";
import type { BoardData, SourceMode } from "@/lib/dashboard/source/types";
import { loadSection } from "./load";
import { currentMode } from "./source";

type BoardDeps = {
  mode: () => SourceMode;
  /** The section loader; the session check, rate limit and cache all live in it. */
  load: typeof loadSection;
};

const defaults: BoardDeps = { mode: () => currentMode(process.env), load: loadSection };
const unavailable = { status: "error", mode: "live", code: "unavailable" } as const;

/**
 * The live data for "My board" (A2b). Sample mode returns null: the widgets keep their own sample data and labels.
 * Live mode reads the same five sections as the section pages, plus the monitor alerts and Listener posts (A6), through loadSection, so a signed-out request is
 * unavailable for every widget and never reaches the dev project. A bad config shows as unavailable too, never as sample.
 */
export async function loadBoard(p: { range: RangeDays; model: ModelFilter }, deps: BoardDeps = defaults): Promise<BoardData | null> {
  let mode: SourceMode;
  try {
    mode = deps.mode();
  } catch {
    return { mentions: unavailable, answers: unavailable, sources: unavailable, searches: unavailable, seo: unavailable, alerts: unavailable, listener: unavailable };
  }
  if (mode === "sample") return null;
  // Only Mentions is computed per model on the server. The other sections load as their pages do (the widgets filter by
  // model in the browser), so the board and the section pages share one cache entry.
  const r = { range: p.range };
  const [mentions, answers, sources, searches, seo, alerts, listener] = await Promise.all([
    deps.load("mentions", { range: p.range, model: p.model }),
    deps.load("answers", r),
    deps.load("sources", r),
    deps.load("searches", r),
    deps.load("seo", r),
    deps.load("monitorAlerts", r),
    deps.load("listenerMentions", r),
  ]);
  return { mentions, answers, sources, searches, seo, alerts, listener };
}
