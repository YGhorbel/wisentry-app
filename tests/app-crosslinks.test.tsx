import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { isValidElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/app/shell/AppShell";
import { FinishSetupBanner } from "@/components/app/shell/FinishSetupBanner";
import { FinishSetupLoader } from "@/components/app/shell/FinishSetupLoader";
import { WidgetShell } from "@/components/dashboard/widget-shell";
import { StudioHomeFromUrl } from "@/components/studio/StudioHomeFromUrl";
import { askHref, askQuestionFor } from "@/lib/dashboard/ask";
import { WIDGET_IDS, WIDGET_REGISTRY, type WidgetId } from "@/lib/dashboard/widget-registry";
import { matchIntent, INTENTS } from "@/lib/studio/intents";
import { cleanPrefill, MAX_PREFILL } from "@/lib/studio/prefill";
import { ASK_PROMPTS } from "@/lib/studio/sample";
import { isShowable } from "@/lib/studio/showable";

// B10 of the app redesign (issue #246, journey step 8 and N1): every Board widget gets "Ask about this", which opens
// Studio with the question prefilled (never sent), and Studio reads `?q=`.
let search = "";
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

/** The widget the group's lead question answers, so a group fallback still lands on the right Studio answer. */
function leadWidgetOf(id: WidgetId): WidgetId | undefined {
  const group = WIDGET_REGISTRY[id].group;
  return INTENTS.find((i) => i.lead && WIDGET_REGISTRY[i.widgetId].group === group)?.widgetId;
}

describe("Ask about this: the question per widget", () => {
  it("widgets Studio can draw ask our own fixed question for them", () => {
    for (const id of WIDGET_IDS) if (isShowable(id)) expect(askQuestionFor(id)).toBe(ASK_PROMPTS[id]);
  });

  it("every widget's question routes to that widget, or to its group's lead widget", () => {
    for (const id of WIDGET_IDS) {
      const q = askQuestionFor(id);
      expect(q.length, id).toBeGreaterThan(0);
      expect(q.length, id).toBeLessThanOrEqual(MAX_PREFILL);
      const routed = matchIntent(q)?.widgetId;
      expect([id, leadWidgetOf(id)], `${id}: "${q}" routed to ${routed}`).toContain(routed);
    }
  });

  it("puts other widget titles mid-sentence, keeping acronyms", () => {
    expect(askQuestionFor("responses")).toBe("Tell me about responses");
    expect(askQuestionFor("kpis")).toBe("Tell me about KPI cards");
    expect(askQuestionFor("sov-leaderboard")).toBe("Tell me about SoV leaderboard");
  });

  it("links to /studio?q= and survives the prefill cleaning unchanged", () => {
    for (const id of WIDGET_IDS) {
      const url = new URL(askHref(id), "https://app.test");
      expect(url.pathname).toBe("/studio");
      expect(cleanPrefill(url.searchParams.get("q"))).toBe(askQuestionFor(id));
    }
  });
});

describe("Ask about this: the widget header", () => {
  it("shows a link to Studio with the widget's question when the board is not being edited", () => {
    render(
      <WidgetShell id="visibility" editing={false} limit={null}>
        <p>body</p>
      </WidgetShell>,
    );
    const link = screen.getByRole("link", { name: "Ask about this: Visibility by brand" });
    expect(link.getAttribute("href")).toBe(askHref("visibility"));
    expect(link.getAttribute("data-slot")).toBe("button");
    expect(link.textContent).toContain("Ask about this");
  });

  it("hides it in edit mode, where the header holds the move and remove controls", () => {
    render(
      <WidgetShell id="visibility" editing limit={null} onRemove={() => {}}>
        <p>body</p>
      </WidgetShell>,
    );
    expect(screen.queryByRole("link", { name: /Ask about this/ })).toBeNull();
  });

  it("opens Studio with the composer prefilled from the link, without sending", () => {
    for (const id of ["visibility", "citations", "seo-devices"] as const) {
      search = new URL(askHref(id), "https://app.test").search.slice(1);
      render(<StudioHomeFromUrl />);
      expect((screen.getByLabelText("Your question") as HTMLTextAreaElement).value).toBe(askQuestionFor(id));
      expect(screen.queryByRole("status")).toBeNull();
      cleanup();
    }
  });
});

// "Finish setup (step n of 4)" (issue #246, skip and resume): shown in the shell until the first run is done. It reads
// only the existing GET /api/projects/first-run; any refusal, bad body or network error hides it.
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("Finish setup banner", () => {
  it.each([
    [{ status: "not_started" }, 1, "Describe"],
    [{ status: "not_started", code: "consent_required" }, 3, "Accept the terms"],
    [{ status: "not_started", code: "no_class" }, 4, "First run"],
    [{ status: "not_started", code: "class_set" }, 4, "First run"],
    [{ status: "running" }, 4, "First run"],
    [{ status: "failed", code: "stale" }, 4, "First run"],
  ])("%o reads as step %i (%s)", async (view, step, label) => {
    const fetchFn = reply(view);
    render(<FinishSetupBanner fetchFn={fetchFn as unknown as typeof fetch} />);
    const link = await screen.findByRole("link", { name: `Finish setup (step ${step} of 4)` });
    expect(link.getAttribute("href")).toBe("/onboarding");
    expect(screen.getByText(`Next: ${label}`)).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledWith("/api/projects/first-run", { method: "GET", cache: "no-store" });
  });

  it.each([
    ["the first run is done", reply({ status: "done" })],
    ["signed out", reply({ error: "Unauthorized" }, 401)],
    ["no agents server", reply({ error: "Agents server is not configured" }, 503)],
    ["no project", reply({ error: "Not found" }, 404)],
    ["an unexpected body", reply({ status: "done", note: "free text" })],
    ["a network error", vi.fn(async () => { throw new Error("offline"); })],
  ])("stays hidden when %s", async (_why, fetchFn) => {
    render(<FinishSetupBanner fetchFn={fetchFn as unknown as typeof fetch} />);
    await waitFor(() => expect(fetchFn).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole("link", { name: /Finish setup/ })).toBeNull();
  });

  it("sits in the shell between the header and main, on Board and Studio alike", async () => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    vi.stubGlobal("fetch", reply({ status: "not_started", code: "consent_required" }));
    try {
      for (const className of ["dash", "studio"]) {
        render(
          <AppShell className={className} setupBanner={<FinishSetupBanner />}>
            <h1>Page</h1>
          </AppShell>,
        );
        // The whole shell renders, then a fetch and a second render show the banner, and each findByRole poll scans the
        // whole shell: no timer, about 170 ms alone, but a loaded full run can pass findBy's 1 s default, so wait up to 5 s.
        const link = await screen.findByRole("link", { name: "Finish setup (step 3 of 4)" }, { timeout: 5_000 });
        const main = screen.getByRole("main");
        expect(main.contains(link)).toBe(false);
        expect(link.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        cleanup();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the shell asks nothing unless the layout passes the banner", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      render(
        <AppShell className="dash">
          <h1>Page</h1>
        </AppShell>,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the layout loader mounts the banner only where the gateway works (DEPLOY_ENV=development)", async () => {
    for (const [env, shown] of [["development", true], ["production", false], [undefined, false]] as const) {
      vi.stubEnv("DEPLOY_ENV", env);
      const out = await FinishSetupLoader();
      expect(isValidElement(out) && out.type === FinishSetupBanner, String(env)).toBe(shown);
    }
    vi.unstubAllEnvs();
  });
});
