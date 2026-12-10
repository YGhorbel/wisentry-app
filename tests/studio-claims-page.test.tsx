import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/studio/claims/page";
import { ClaimsPage } from "@/components/studio/ClaimsPage";
import { claimsLive } from "@/components/studio/ClaimsLoader";
import { VERDICT_LABEL } from "@/lib/studio/claim-labels";
import { SAMPLE_CLAIMS } from "@/lib/studio/claims";

const row = {
  promptText: "where can I buy a vitamin c serum", engineId: "chatgpt", day: "2026-11-10", surface: "api", claim: "Lumen ships to Germany and nowhere else",
  label: "unverified", cause: "not_checked", facts: [{ text: "Countries: Germany, France", origin: "founder" }, { text: "We ship to Spain.", origin: "site", url: "https://lumen.example/shipping" }],
  citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com" }],
};
const body = { today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 }, checked: false, counts: { supported: 0, contradicted: 0, unverified: 1 }, claims: [row] };
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const stub = (fn: () => Response) => {
  const f = vi.fn(async () => fn());
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AI claims page (#177)", () => {
  it("is noindex and live only in the dev Studio with the agents server configured", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(claimsLive({ DEPLOY_ENV: "production" })).toBe(false);
    expect(claimsLive({ DEPLOY_ENV: "development" })).toBe(false);
    expect(claimsLive({ DEPLOY_ENV: "development", AGENTS_URL: "http://agents", MASTRA_INTERNAL_TOKEN: "t".repeat(32) })).toBe(true);
  });

  it("shows the labelled sample with one h1 and makes no call when not live", () => {
    const f = stub(() => reply(body));
    render(<ClaimsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Sample data")).toBeTruthy();
    expect(screen.getByText(SAMPLE_CLAIMS.claims[0]!.claim)).toBeTruthy();
    expect(screen.getByText("Contradicts your facts")).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });

  it("reads the gateway and shows the claim, engine, label, facts, citations and how it was read", async () => {
    const f = stub(() => reply(body));
    render(<ClaimsPage live />);
    const item = (await screen.findByText(row.claim)).closest("li")!;
    expect(f.mock.calls[0]).toBeTruthy();
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/studio/claims");
    expect(screen.queryByText("Sample data")).toBeNull();
    const li = within(item);
    expect(li.getByText("Not checked yet")).toBeTruthy();
    expect(li.getByText(/ChatGPT/).textContent).toContain("via the API");
    expect(li.getByText(/where can I buy/)).toBeTruthy();
    expect(li.getByText("Countries: Germany, France")).toBeTruthy();
    const cite = li.getByRole("link", { name: /Byrdie/ });
    expect(cite.getAttribute("href")).toBe("https://byrdie.com/a");
    expect(cite.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(li.getByRole("link", { name: /Your site/ }).getAttribute("href")).toBe("https://lumen.example/shipping");
    expect(screen.getByText(/No checker is connected yet/)).toBeTruthy();
  });

  it("shows an empty state, and fixed sentences on failure with a retry", async () => {
    stub(() => reply({ ...body, counts: { supported: 0, contradicted: 0, unverified: 0 }, claims: [] }));
    render(<ClaimsPage live />);
    expect(await screen.findByText(/No AI answers mention your brand/)).toBeTruthy();
    cleanup();
    let n = 0;
    stub(() => (n++ === 0 ? reply({ error: "secret upstream detail" }, 502) : reply(body)));
    render(<ClaimsPage live />);
    expect(await screen.findByText("AI claims are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText(/secret/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(row.claim)).toBeTruthy();
  });

  it("refuses a body with a stray field or an unsafe link", async () => {
    stub(() => reply({ ...body, claims: [{ ...row, citations: [{ ...row.citations[0], url: "javascript:alert(1)" }] }] }));
    render(<ClaimsPage live />);
    expect(await screen.findByText("AI claims are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText(row.claim)).toBeNull();
  });

  it("labels every AI-claim row with both axes: Observed evidence and the check's verdict, as words (P5, #182)", async () => {
    render(<ClaimsPage />);
    SAMPLE_CLAIMS.claims.forEach((c) => {
      const li = within(screen.getByText(c.claim).closest("li")!);
      expect(li.getByText("Observed").closest("[data-evidence]")?.getAttribute("data-evidence")).toBe("observed");
      expect(li.getByText(VERDICT_LABEL[c.label]).closest("[data-verdict]")?.getAttribute("data-verdict")).toBe(c.label);
    });
    expect(screen.getAllByText("What these labels mean")).toHaveLength(1);
    cleanup();
    stub(() => reply(body));
    render(<ClaimsPage live />);
    const li = within((await screen.findByText(row.claim)).closest("li")!);
    expect(li.getByText("Observed")).toBeTruthy();
    expect(li.getByText("Unverified")).toBeTruthy();
    expect(li.getByText("Not checked yet")).toBeTruthy();
  });

  it("does not claim to be unique", () => {
    render(<ClaimsPage />);
    expect(document.body.textContent).not.toMatch(/\bonly\b|unique|first to|no one else/i);
  });
});
