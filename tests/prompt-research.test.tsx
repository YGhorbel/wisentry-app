import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PageHeader } from "@/components/dashboard/chrome";
import { afterEach, describe, expect, it } from "vitest";
import { PromptResearchTab } from "@/components/dashboard/prompt-research-tab";
import { PromptsSettings } from "@/components/dashboard/settings-view";
import { SAMPLE_PROMPT_RESEARCH } from "@/lib/dashboard/gtm-data";
import { SECTIONS, parseSectionTab, sectionHref } from "@/lib/dashboard/sections";
import type { PromptResearchView, Sourced } from "@/lib/dashboard/source/types";

afterEach(cleanup);

const ok = (data: PromptResearchView, isSample = true): Sourced<PromptResearchView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T08:00:00.000Z", data,
});
const row = (name: string) => screen.getByRole("row", { name: new RegExp(name) });

describe("Searches tab registry", () => {
  it("adds Prompt research after Query Fan-Out and Web Queries and parses ?tab=prompt-research", () => {
    const values = SECTIONS.searches.tabs.map((t) => t.value);
    expect(values).toEqual(["fanout", "web-queries", "prompt-research"]);
    const tab = SECTIONS.searches.tabs.find((t) => t.value === "prompt-research");
    expect(tab?.label).toBe("Prompt research");
    expect(tab?.promptOnly).toBeUndefined();
    expect(parseSectionTab("searches", "prompt-research")).toBe("prompt-research");
    expect(sectionHref("searches", "prompt-research")).toBe("/dashboard/searches?tab=prompt-research");
  });
});

describe("Prompt research page heading", () => {
  it("renders exactly one h1 (the page header) with the tab adding only h2 headings", () => {
    render(
      <>
        <PageHeader title="Searches" subtitle="Sample subtitle" />
        <PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />
      </>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThan(0);
  });
});

describe("PromptResearchTab", () => {
  it("shows the SAMPLE label, a heading, the last pull day and a captioned ranked table", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /Questions worth tracking/ })).toBeTruthy();
    expect(screen.getByText(/Last pull: 17 Nov/)).toBeTruthy();
    expect(screen.getByRole("table", { name: /Prompt research/ })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(1 + SAMPLE_PROMPT_RESEARCH.ranked.length);
  });

  it("renders rank, source label, numbers and tracked state as words", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    const r1 = row("best vitamin c serum");
    expect(within(r1).getByText("Search Console")).toBeTruthy();
    expect(within(r1).getByText("4,200")).toBeTruthy();
    expect(within(r1).getByText("130")).toBeTruthy();
    expect(within(r1).getByText("On")).toBeTruthy();
    expect(within(row("sample serum vs sample rival")).getByText("Brief")).toBeTruthy();
    expect(within(row("gentle retinol")).getByText("Off")).toBeTruthy();
    expect(within(row("gentle retinol")).getByText("Suggested")).toBeTruthy();
  });

  it("shows a dash and the no-signal note when signal is none, never a zero", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    const r = row("gentle retinol");
    expect(within(r).getAllByText("-").length).toBe(2);
    expect(within(r).getByText("No Search Console signal")).toBeTruthy();
    expect(within(r).queryByText("0")).toBeNull();
  });

  it("links each tracked state to Settings > Prompts and has no toggle", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    const link = within(row("best vitamin c serum")).getByRole("link", { name: /Open in Settings.*best vitamin c serum/ });
    expect(link.getAttribute("href")).toBe("/dashboard/settings/prompts");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("puts the full prompt text in a title attribute", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    expect(screen.getByTitle("best vitamin c serum for sensitive skin")).toBeTruthy();
  });

  it("filters by source and announces the count politely", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    const live = screen.getByTestId("prompt-research-count");
    expect(live.getAttribute("aria-live")).toBe("polite");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "brief" } });
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(live.textContent).toContain("1 of 3");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "user" } });
    expect(screen.getByText("No prompts match this filter.")).toBeTruthy();
  });

  it("with only no-signal rows keeps the list and explains why", () => {
    const ranked = SAMPLE_PROMPT_RESEARCH.ranked.map((r) => ({ ...r, impressions: 0, clicks: 0, signal: "none" as const }));
    render(<PromptResearchTab value={ok({ pullId: "pull_sample", ranked })} />);
    expect(screen.getByText(/These come from your brief only\. They have no Search Console signal yet\./)).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(1 + ranked.length);
  });

  it("does not show the brief-only note when some rows have signal", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    expect(screen.queryByText(/These come from your brief only/)).toBeNull();
  });

  it("shows the live badge for live data, not SAMPLE", () => {
    render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH, false)} />);
    expect(screen.getByText(/Live, updated 17 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("loading shows a status region", () => {
    render(<PromptResearchTab value={undefined} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });

  it("empty no_data says nothing is pulled and shows a visible placeholder for the connect path", () => {
    render(<PromptResearchTab value={{ status: "empty", reason: "no_data", mode: "live" } as Sourced<PromptResearchView>} />);
    expect(screen.getByText("Nothing pulled yet")).toBeTruthy();
    expect(screen.getByText("Connect Search Console to rank your questions.")).toBeTruthy();
    expect(screen.getByText(/\[PLACEHOLDER: .*Search Console.*\]/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("empty no_brand offers Settings > Brand", () => {
    render(<PromptResearchTab value={{ status: "empty", reason: "no_brand", mode: "live" } as Sourced<PromptResearchView>} />);
    expect(screen.getByRole("link", { name: /Set up your brand/ }).getAttribute("href")).toBe("/dashboard/settings/brand");
  });

  it("errors show Try again (not for rate_limited) and no rows", () => {
    let calls = 0;
    const err = (code: "unavailable" | "rate_limited") => ({ status: "error", code, mode: "live" }) as Sourced<PromptResearchView>;
    render(<PromptResearchTab value={err("unavailable")} onRetry={() => { calls++; }} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(calls).toBe(1);
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    render(<PromptResearchTab value={err("rate_limited")} onRetry={() => {}} />);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("defaults to sample data with no props and renders no h1", () => {
    const { container } = render(<PromptResearchTab />);
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("h1").length).toBe(0);
  });

  it("stacks below md: cards with data labels and no fixed-width table", () => {
    const { container } = render(<PromptResearchTab value={ok(SAMPLE_PROMPT_RESEARCH)} />);
    expect(container.querySelector("table")?.className).toContain("max-md:block");
    expect(container.querySelector("[data-label='Impressions']")).toBeTruthy();
  });
});

describe("Settings > Prompts research link", () => {
  it("shows a Suggested by research strip linking to the Searches tab", () => {
    render(<PromptsSettings />);
    const link = screen.getByRole("link", { name: /Suggested by research/ });
    expect(link.getAttribute("href")).toBe("/dashboard/searches?tab=prompt-research");
  });
});
