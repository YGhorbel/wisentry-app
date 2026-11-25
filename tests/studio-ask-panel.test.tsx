import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { AnswerState, Suggestion, answerKindFor, type AnswerKind } from "@/components/studio/AnswerStates";
import { askStudio, replyFor, type AskedPart } from "@/components/studio/ask-client";
import { PANEL_RENDERERS, ResultBody, drawable, followUps } from "@/components/studio/ResultPanel";
import { WIDGET_GROUPS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";
import { ASK_GROUPS, ASK_PROMPTS, SAMPLE_PLAYGROUND, questionForIntent } from "@/lib/studio";
import { matchIntent } from "@/lib/studio/intents";
import { STUDIO_SHOWABLE } from "@/lib/studio/showable";
import type { VisualisePart } from "@/lib/studio/types";
import { askFetch, statusFetch } from "./studio-ask-fake";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const item = SAMPLE_PLAYGROUND.panelItems[0]!;
const okPart = (over: Partial<typeof item> = {}): VisualisePart => ({
  type: "tool-visualise", toolCallId: "vis_1", state: "output-available", input: { widgetId: "share" }, output: { status: "ok", item: { ...item, ...over } },
});
const asked = (part: VisualisePart): AskedPart => ({ origin: "studio-ask", part });

describe("ask client (H28)", () => {
  it("reads one checked tool-visualise part from the real handler for every showable widget", async () => {
    for (const id of STUDIO_SHOWABLE) {
      const out = await askStudio({ intentId: id }, askFetch() as unknown as typeof fetch);
      expect(out.kind).toBe("part");
      if (out.kind !== "part") continue;
      expect(out.asked.origin).toBe("studio-ask");
      const drawn = drawable(out.asked);
      expect(drawn?.widgetId).toBe(id);
      expect(PANEL_RENDERERS[id]!.draw(drawn!.data)).not.toBeNull();
    }
  });

  it("maps statuses to states and never guesses on a broken body", async () => {
    const f = (s: number) => statusFetch(s) as unknown as typeof fetch;
    expect(await askStudio({ text: "x" }, f(400))).toEqual({ kind: "failed", state: "bad_input" });
    expect(await askStudio({ text: "x" }, f(429))).toEqual({ kind: "failed", state: "rate_limited" });
    expect(await askStudio({ text: "x" }, f(500))).toEqual({ kind: "failed", state: "unavailable" });
    const offline = vi.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch;
    expect(await askStudio({ text: "x" }, offline)).toEqual({ kind: "failed", state: "unavailable" });
    const junk = vi.fn(async () => new Response("data: {\"type\":\"nope\"}\n\n", { status: 200 })) as unknown as typeof fetch;
    expect(await askStudio({ text: "x" }, junk)).toEqual({ kind: "failed", state: "bad_data" });
  });

  it("writes only the fixed reply, keeping the SAMPLE label", () => {
    expect(replyFor(item)).toBe("[SAMPLE] Here is share of voice, 30 days.");
    expect(replyFor({ ...item, sample: false, title: "Share of voice, 7 days" })).toBe("Here is share of voice, 7 days.");
  });
});

describe("panel gate (D8.6)", () => {
  it("draws only an ok part from our own route that passes the schemas and has a renderer", () => {
    expect(drawable(asked(okPart()))?.id).toBe(item.id);
    expect(drawable({ origin: "elsewhere", part: okPart() } as unknown as AskedPart)).toBeNull();
    expect(drawable(null)).toBeNull();
    expect(drawable(asked({ ...okPart(), output: { status: "empty", reason: "no_runs" } }))).toBeNull();
    expect(drawable(asked(okPart({ data: { slices: "nope" } })))).toBeNull();
    expect(drawable(asked(okPart({ widgetId: "fanout" })))).toBeNull();
  });

  it("has a renderer for every showable widget, and each fixed question maps back to its widget", () => {
    for (const id of STUDIO_SHOWABLE) {
      expect(PANEL_RENDERERS[id]).toBeTruthy();
      expect(matchIntent(ASK_PROMPTS[id])?.widgetId).toBe(id);
    }
  });

  it("shows the text line for a widget with no renderer", () => {
    render(<ResultBody item={{ ...item, widgetId: "fanout" }} />);
    expect(screen.getByText("This result cannot be drawn yet.")).toBeTruthy();
  });

  it("offers 2 or 3 follow-ups from the same group, showable ones as chips that prefill", () => {
    for (const id of STUDIO_SHOWABLE) {
      const ids = followUps(id);
      expect(ids.length).toBeGreaterThanOrEqual(2);
      expect(ids.length).toBeLessThanOrEqual(3);
      for (const f of ids) expect(WIDGET_REGISTRY[f].group).toBe(WIDGET_REGISTRY[id].group);
      expect(ids).not.toContain(id);
    }
    const onAsk = vi.fn();
    render(<ResultBody item={item} onAsk={onAsk} />);
    const group = screen.getByRole("group", { name: "Follow-up questions" });
    expect(within(group).getAllByRole("link").length + within(group).queryAllByRole("button").length).toBe(followUps("share").length);
  });
});

describe("answer states (D8.5)", () => {
  const show = (kind: AnswerKind, onRetry = vi.fn(), onAsk = vi.fn()) =>
    render(<AnswerState kind={kind} closest={["share", "visibility", "fanout"]} onAsk={onAsk} onRetry={onRetry} />);

  it.each([
    ["cant_answer", "status", "I can't answer that yet. These are the closest:"],
    ["bad_input", "status", "I could not read that question. Try one of these."],
    ["no_brand", "status", "Add your brand first, then ask again."],
    ["no_runs", "status", "No answers collected yet. The first run fills this in."],
    ["no_data", "status", "Nothing to chart for this yet."],
    ["error", "alert", "Could not load this right now. Nothing was changed."],
    ["rate_limited", "alert", "Too many requests. Try again in a minute."],
    ["loading", "status", "Building your chart..."],
  ] as const)("%s reads as a %s with the fixed copy", (kind, role, copy) => {
    show(kind);
    expect(screen.getByRole(role).textContent).toContain(copy);
  });

  it("can't answer offers 3 closest chips and Browse groups; non-showable ones open in the dashboard", () => {
    const onAsk = vi.fn();
    show("cant_answer", vi.fn(), onAsk);
    const group = screen.getByRole("group", { name: "Closest questions" });
    fireEvent.click(within(group).getByRole("button", { name: WIDGET_REGISTRY.share.title }));
    expect(onAsk).toHaveBeenCalledWith(ASK_PROMPTS.share);
    expect(within(group).getByRole("link", { name: /Opens in dashboard/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Browse groups" }).getAttribute("href")).toBe(`/dashboard?group=${WIDGET_REGISTRY.share.group}`);
  });

  it("has the right next steps for no brand and no runs", () => {
    show("no_brand");
    expect(screen.getByRole("link", { name: "Add brand" }).getAttribute("href")).toBe("/dashboard/settings/brand");
    cleanup();
    show("no_runs");
    expect(screen.getByRole("link", { name: "See runs" }).getAttribute("href")).toBe("/studio/runs");
  });

  it("keeps Try again disabled for 60 seconds when rate limited", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    show("rate_limited", onRetry);
    const btn = screen.getByRole("button", { name: "Try again" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("maps outputs to states", () => {
    expect(answerKindFor({ status: "error", code: "unknown_widget" })).toBe("cant_answer");
    expect(answerKindFor({ status: "error", code: "unsupported_widget" })).toBe("cant_answer");
    expect(answerKindFor({ status: "error", code: "bad_data" })).toBe("error");
    expect(answerKindFor({ status: "error", code: "not_in_class" })).toBe("not_in_class");
    expect(answerKindFor({ status: "empty", reason: "no_brand" })).toBe("no_brand");
  });

  it("a non-showable suggestion is a link, never a chip", () => {
    render(<Suggestion id="fanout" onAsk={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link").textContent).toContain("Opens in dashboard");
  });
});

describe("group links (#159 section 1)", () => {
  it("links every group by its lead intent id and prefills only known ids", () => {
    expect(ASK_GROUPS).toHaveLength(WIDGET_GROUPS.length);
    for (const g of ASK_GROUPS) expect(questionForIntent(g.intentId)).toBe(g.question);
    expect(questionForIntent("nope")).toBe("");
    expect(questionForIntent(null)).toBe("");
  });
});
