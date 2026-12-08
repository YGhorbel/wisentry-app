import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InboxPage } from "@/components/studio/InboxPage";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { RunsPage } from "@/components/studio/RunsPage";
import { StudioHome } from "@/components/studio/StudioHome";
import { StudioListPage } from "@/components/studio/StudioListPage";
import { StudioShell } from "@/components/studio/StudioShell";
import { NEW_PLAYGROUND, SAMPLE_INBOX, SAMPLE_PLAYGROUND } from "@/lib/studio";

// The "Sample data" badge shows only where the page really shows sample data. The Studio shell used to render it on every page,
// so live Inbox and Runs carried it too. Each case renders the page inside the shell, as the layout does.

vi.mock("next/navigation", () => ({
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const runs = {
  rows: [{ id: "3f1c2a90-7b1e-4c55-9d1a-0c2b8e5f6a71", startedAt: "2026-11-18T06:00:00.000Z", what: "listener-workflow · schedule", sources: 3, costUsd: 0.4, durationMs: 1000, status: "ok", steps: [] }],
  spendUsd: 0.4, capUsd: 5,
};
const BODIES: Record<string, unknown> = { "/api/studio/runs": runs, "/api/studio/inbox": { items: [SAMPLE_INBOX.items[0]] }, "/api/studio/plugins": { rows: [] } };
function stubGateway() {
  const f = vi.fn(async (u: RequestInfo | URL) => reply(BODIES[String(u).split("?")[0]!] ?? {}));
  vi.stubGlobal("fetch", f);
  return f;
}
const inShell = (page: ReactNode) => render(<StudioShell>{page}</StudioShell>);
const badges = () => screen.queryAllByText("Sample data");

describe("Sample data badge, live mode", () => {
  it("is absent on live Runs", async () => {
    stubGateway();
    inShell(<RunsPage live />);
    expect(await screen.findByText("listener-workflow · schedule")).toBeTruthy();
    expect(badges()).toHaveLength(0);
  });

  it("is absent on live Inbox", async () => {
    stubGateway();
    inShell(<InboxPage live />);
    expect(await screen.findByText(/^Live/)).toBeTruthy();
    expect(badges()).toHaveLength(0);
  });

  it("is absent on a live list page and while a page is still loading", async () => {
    stubGateway();
    inShell(<StudioListPage kind="plugins" live />);
    expect(await screen.findByText("No plugins available yet.")).toBeTruthy();
    expect(badges()).toHaveLength(0);
    cleanup();
    inShell(<RunsPage pending />);
    expect(badges()).toHaveLength(0);
  });

  it("is absent on a new playground, which holds no sample data", () => {
    inShell(<PlaygroundView playground={NEW_PLAYGROUND} />);
    expect(badges()).toHaveLength(0);
  });
});

describe("Sample data badge, sample mode", () => {
  it("shows once on sample Runs", () => {
    inShell(<RunsPage />);
    expect(badges()).toHaveLength(1);
  });

  it("shows once on sample Inbox", () => {
    inShell(<InboxPage live={false} />);
    expect(badges()).toHaveLength(1);
  });

  it("shows once on sample Plugins and Scheduled", () => {
    inShell(<StudioListPage kind="plugins" live={false} />);
    expect(badges()).toHaveLength(1);
    cleanup();
    inShell(<StudioListPage kind="scheduled" live={false} />);
    expect(badges()).toHaveLength(1);
  });

  it("shows on the Studio home, whose project and plugins are sample", () => {
    inShell(<StudioHome />);
    expect(badges()).toHaveLength(1);
  });

  it("shows on a sample playground", () => {
    inShell(<PlaygroundView playground={SAMPLE_PLAYGROUND} />);
    expect(badges().length).toBeGreaterThan(0);
  });
});
