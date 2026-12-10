import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PageHeader } from "@/components/dashboard/chrome";
import { afterEach, describe, expect, it } from "vitest";
import { AiAccessTab } from "@/components/dashboard/ai-access-tab";
import { SAMPLE_AI_ACCESS } from "@/lib/dashboard/gtm-data";
import { SECTIONS, parseSectionTab } from "@/lib/dashboard/sections";
import type { AiAccessView, Sourced } from "@/lib/dashboard/source/types";

afterEach(cleanup);

const ok = (data: AiAccessView, isSample = true): Sourced<AiAccessView> => ({
  status: "ok", mode: isSample ? "sample" : "live", isSample, asOf: "2026-11-17T08:00:00.000Z", data,
});
const row = (name: string) => screen.getByRole("row", { name: new RegExp(name) });

describe("SEO tab registry", () => {
  it("lists AI access between Technical SEO and Backlinks and parses ?tab=ai-access", () => {
    const values = SECTIONS.seo.tabs.map((t) => t.value);
    expect(values.indexOf("ai-access")).toBe(values.indexOf("technical") + 1);
    expect(values.indexOf("ai-access")).toBeLessThan(values.indexOf("backlinks"));
    expect(SECTIONS.seo.tabs.find((t) => t.value === "ai-access")?.label).toBe("AI access");
    expect(parseSectionTab("seo", "ai-access")).toBe("ai-access");
  });
});

describe("AI access page heading", () => {
  it("renders exactly one h1 (the page header) with the tab adding only h2 headings", () => {
    render(
      <>
        <PageHeader title="SEO" subtitle="Sample subtitle" />
        <AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />
      </>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).length).toBeGreaterThan(0);
  });
});

describe("AiAccessTab", () => {
  it("shows the SAMPLE label, a heading with the host, robots and llms status, and a captioned table", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />);
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: /Can AI crawlers read shop\.example\.com/ })).toBeTruthy();
    expect(screen.getByText(/robots\.txt: Found/)).toBeTruthy();
    expect(screen.getByText(/llms\.txt: Missing/)).toBeTruthy();
    expect(screen.getByRole("table", { name: /AI crawler access/ })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(1 + SAMPLE_AI_ACCESS.bots.length);
  });

  it("shows access as words, not colour alone, and pages blocked as 'n of m'", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />);
    expect(within(row("^GPTBot")).getByText("Blocked")).toBeTruthy();
    expect(within(row("^GPTBot")).getByText("4 of 4")).toBeTruthy();
    expect(within(row("PerplexityBot")).getByText("Partial")).toBeTruthy();
    expect(within(row("PerplexityBot")).getByText("1 of 4")).toBeTruthy();
    expect(within(row("OAI-SearchBot")).getByText("Allowed")).toBeTruthy();
  });

  it("flags a blocked bot seen crawling, and tells 0 days apart from no log data", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />);
    expect(within(row("^GPTBot")).getByText("Blocked, but seen crawling")).toBeTruthy();
    expect(within(row("^GPTBot")).getByText("3 days")).toBeTruthy();
    expect(within(row("OAI-SearchBot")).getByText("9 days")).toBeTruthy();
    expect(within(row("PerplexityBot")).getByText("0 days")).toBeTruthy();
    cleanup();
    render(<AiAccessTab value={ok({ ...SAMPLE_AI_ACCESS, evidence: null })} />);
    expect(screen.getAllByText("No log data").length).toBe(SAMPLE_AI_ACCESS.bots.length);
    expect(screen.queryByText("0 days")).toBeNull();
    cleanup();
    render(<AiAccessTab value={ok({ ...SAMPLE_AI_ACCESS, evidence: { noLogData: true, bots: [] } })} />);
    expect(screen.getAllByText("No log data").length).toBe(SAMPLE_AI_ACCESS.bots.length);
  });

  it("filters by purpose and by blocked only, and announces the count politely", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />);
    const live = screen.getByTestId("ai-access-count");
    expect(live.getAttribute("aria-live")).toBe("polite");
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "training" } });
    expect(screen.getAllByRole("row")).toHaveLength(1 + 2);
    expect(live.textContent).toContain("2 of 5");
    fireEvent.click(screen.getByLabelText("Blocked only"));
    expect(screen.getAllByRole("row")).toHaveLength(1 + 1);
    expect(screen.getByText("GPTBot")).toBeTruthy();
  });

  it("shows a message when a filter leaves no bots", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS)} />);
    fireEvent.change(screen.getByLabelText("Purpose"), { target: { value: "other" } });
    expect(screen.getByText("No bots match these filters.")).toBeTruthy();
  });

  it("with robots unknown shows a banner, no rows and never the word Allowed", () => {
    render(<AiAccessTab value={ok({ ...SAMPLE_AI_ACCESS, robots: "unknown", bots: [] })} />);
    expect(screen.getByText(/We could not read robots\.txt/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Allowed")).toBeNull();
  });

  it("with robots missing explains the default and still lists bots", () => {
    render(<AiAccessTab value={ok({ ...SAMPLE_AI_ACCESS, robots: "missing" })} />);
    expect(screen.getByText(/No robots\.txt found\. Crawlers are allowed by default\./)).toBeTruthy();
    expect(screen.getAllByRole("row").length).toBeGreaterThan(1);
  });

  it("describes each llms.txt state, with size and heading when present", () => {
    const withLlms = (llms: AiAccessView["llms"]) => <AiAccessTab value={ok({ ...SAMPLE_AI_ACCESS, llms })} />;
    render(withLlms({ state: "present", bytes: 1200, hasH1: true }));
    expect(screen.getByText(/llms\.txt: Present \(1\.2 kB, has heading\)/)).toBeTruthy();
    cleanup();
    render(withLlms({ state: "blocked" }));
    expect(screen.getByText(/llms\.txt: Blocked/)).toBeTruthy();
    cleanup();
    render(withLlms({ state: "error" }));
    expect(screen.getByText(/llms\.txt: Could not be read/)).toBeTruthy();
  });

  it("shows the live badge for live data, not SAMPLE", () => {
    render(<AiAccessTab value={ok(SAMPLE_AI_ACCESS, false)} />);
    expect(screen.getByText(/Live, updated 17 Nov 2026/)).toBeTruthy();
    expect(screen.queryByText("SAMPLE")).toBeNull();
  });

  it("loading shows a status region", () => {
    render(<AiAccessTab value={undefined} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });

  it("empty no_data offers the Brand action", () => {
    render(<AiAccessTab value={{ status: "empty", reason: "no_data", mode: "live" } as Sourced<AiAccessView>} />);
    const link = screen.getByRole("link", { name: /Add your site in Settings/ });
    expect(link.getAttribute("href")).toBe("/dashboard/settings/brand");
  });

  it("unavailable and bad_data show Try again and no rows; rate_limited shows no Try again", () => {
    let calls = 0;
    const err = (code: "unavailable" | "bad_data" | "rate_limited") =>
      ({ status: "error", code, mode: "live" }) as Sourced<AiAccessView>;
    render(<AiAccessTab value={err("unavailable")} onRetry={() => { calls++; }} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(calls).toBe(1);
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    render(<AiAccessTab value={err("bad_data")} onRetry={() => {}} />);
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    render(<AiAccessTab value={err("rate_limited")} onRetry={() => {}} />);
    expect(screen.getByText("Try again in a minute")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("defaults to sample data with no props", () => {
    render(<AiAccessTab />);
    expect(screen.getAllByText("SAMPLE").length).toBeGreaterThan(0);
  });
});
