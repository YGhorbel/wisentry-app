import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/studio/gaps/page";
import { GapsPage } from "@/components/studio/GapsPage";
import { SAMPLE_GAPS } from "@/lib/studio/gaps";

const gap = {
  promptText: "gentle serum for sensitive skin", tags: ["compare"], answers: 2, gapAnswers: 2, lastDay: "2026-11-10",
  engines: [{ engineId: "chatgpt", surface: "api" }, { engineId: "perplexity", surface: "api" }], competitors: ["Glow"],
  sources: [{ domain: "byrdie.com", label: "earned", count: 2, urls: [{ url: "https://byrdie.com/a", title: "Byrdie roundup" }] }],
};
const body = {
  today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
  answers: 3, questions: 2, gapQuestions: 1, ownedDomains: ["lumen.example"], counts: { owned: 1, earned: 2, competitor: 1 },
  sources: [
    { domain: "byrdie.com", label: "earned", citations: 2, questions: 1, urls: [{ url: "https://byrdie.com/a", title: "Byrdie roundup", count: 2 }] },
    { domain: "lumen.example", label: "owned", citations: 1, questions: 1, urls: [{ url: "https://lumen.example/p", title: "Lumen serum", count: 1 }] },
  ],
  gaps: [gap],
};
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

describe("AI sources and gaps page (#177 item 5)", () => {
  it("is noindex", () => expect(metadata.robots).toEqual({ index: false, follow: false }));

  it("shows the labelled sample with one h1 and makes no call when not live", () => {
    const f = stub(() => reply(body));
    render(<GapsPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Sample data")).toBeTruthy();
    expect(screen.getByText(SAMPLE_GAPS.gaps[0]!.promptText)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });

  it("reads the gateway and shows the labelled sources and the gap questions with how they were read", async () => {
    const f = stub(() => reply(body));
    render(<GapsPage live />);
    const item = (await screen.findByText(gap.promptText)).closest("li")!;
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/studio/gaps");
    expect(screen.queryByText("Sample data")).toBeNull();
    const sources = within(screen.getByRole("region", { name: /Cited sources/ }));
    const owned = sources.getByText("lumen.example").closest("li")!;
    expect(within(owned).getByText("Your site")).toBeTruthy();
    const earned = sources.getByText("byrdie.com").closest("li")!;
    expect(within(earned).getByText("Third-party")).toBeTruthy();
    const link = within(earned).getByRole("link", { name: /Byrdie roundup/ });
    expect(link.getAttribute("href")).toBe("https://byrdie.com/a");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    const li = within(item);
    expect(li.getByText(/ChatGPT via the API/)).toBeTruthy();
    expect(li.getByText(/Perplexity via the API/)).toBeTruthy();
    expect(li.getByText(/Glow/)).toBeTruthy();
    expect(li.getByText("compare")).toBeTruthy();
    expect(li.getByRole("link", { name: /Byrdie roundup/ }).getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("shows empty states, and fixed sentences on failure with a retry", async () => {
    stub(() => reply({ ...body, answers: 0, questions: 0, gapQuestions: 0, counts: { owned: 0, earned: 0, competitor: 0 }, sources: [], gaps: [] }));
    render(<GapsPage live />);
    expect(await screen.findByText(/No cited sources in this window yet/)).toBeTruthy();
    expect(screen.getByText(/No gaps found in this window/)).toBeTruthy();
    cleanup();
    let n = 0;
    stub(() => (n++ === 0 ? reply({ error: "secret upstream detail" }, 502) : reply(body)));
    render(<GapsPage live />);
    expect(await screen.findByText("AI sources are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText(/secret/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(gap.promptText)).toBeTruthy();
  });

  it("refuses a body with a stray field or an unsafe link", async () => {
    stub(() => reply({ ...body, gaps: [{ ...gap, sources: [{ ...gap.sources[0], urls: [{ url: "javascript:alert(1)", title: "x" }] }] }] }));
    render(<GapsPage live />);
    expect(await screen.findByText("AI sources are not available right now. Try again.")).toBeTruthy();
    expect(screen.queryByText(gap.promptText)).toBeNull();
  });

  it("does not claim to be unique", () => {
    render(<GapsPage />);
    expect(document.body.textContent).not.toMatch(/\bonly\b|unique|first to|no one else|Revnu/i);
  });
});
