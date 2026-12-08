import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { SourcesView, Sourced } from "@/lib/dashboard/source/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/sources",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/dashboard/shell", () => ({
  useDashFilters: () => ({ model: "all", range: 30, setModel: vi.fn(), setRange: vi.fn() }),
}));

import { CitationsView } from "@/components/dashboard/citations-view";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

async function liveWith(newUrls: SourcesView["whatsChanged"]["newUrls"]): Promise<Sourced<SourcesView>> {
  const r = await sampleSource.sources({ projectId: "p", range: 30, model: "all" });
  if (r.status !== "ok") throw new Error("sample not ok");
  return { ...r, mode: "live", isSample: false, data: { ...r.data, whatsChanged: { ...r.data.whatsChanged, newUrls } } };
}

describe("Citations recent changes links (H34b)", () => {
  it("links an https citation with nofollow and leaves a javascript: URL as text", async () => {
    const value = await liveWith([
      { url: "https://byrdie.com/a", domain: "byrdie.com", count: 3, promptCount: 2, category: "reviews" },
      { url: "javascript:alert(1)", domain: "bad.example", count: 1, promptCount: 1, category: "other" },
    ]);
    render(<CitationsView value={value} isSample={false} />);
    const good = screen.getByText("byrdie.com/a").closest("a");
    expect(good?.getAttribute("href")).toBe("https://byrdie.com/a");
    expect(good?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(good?.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("javascript:alert(1)").closest("a")).toBeNull();
  });
});
