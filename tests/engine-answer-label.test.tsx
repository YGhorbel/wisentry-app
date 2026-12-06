import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ANSWERS, type Answer } from "@/lib/dashboard/content";

vi.mock("@/components/dashboard/shell", () => ({ useDashFilters: () => ({ model: "all", range: 30 }) }));
vi.mock("@/components/dashboard/chrome", async (orig) => ({
  ...(await orig<object>()),
  FilterBar: () => null,
  PageHeader: () => null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

import { CitationList, EngineLabel } from "@/components/dashboard/engine-answer";
import { ResponsesView } from "@/components/dashboard/responses-view";
import { SentimentView } from "@/components/dashboard/sentiment-view";
import { MentionRuns } from "@/components/dashboard/mentions-section";
import { BoardWidget } from "@/components/dashboard/board-widgets";
import { citationHref, safeHref } from "@/lib/dashboard/safe-link";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const VIA = "via the API";

/** Each shown answer text sits in a card whose engine label reads "via the API". */
function expectLabelled(count: number) {
  const labels = screen.getAllByTestId("engine-label");
  expect(labels.length).toBeGreaterThanOrEqual(count);
  for (const l of labels) expect(l.textContent).toContain(VIA);
}

describe("safeHref", () => {
  it("keeps http and https URLs", () => {
    expect(safeHref("https://byrdie.com/a")).toBe("https://byrdie.com/a");
    expect(safeHref("http://example.com/")).toBe("http://example.com/");
  });

  it("refuses javascript:, data:, relative and malformed URLs", () => {
    for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,hi", "/dashboard", "mailto:a@b.c", "not a url", "", undefined]) {
      expect(safeHref(bad)).toBeNull();
    }
  });

  it("builds an https link from a bare domain only when it is a hostname", () => {
    expect(citationHref({ domain: "byrdie.com" })).toBe("https://byrdie.com/");
    expect(citationHref({ domain: "javascript:alert(1)" })).toBeNull();
    expect(citationHref({ domain: "evil.com/x?y" })).toBeNull();
    expect(citationHref({ url: "https://byrdie.com/a", domain: "byrdie.com" })).toBe("https://byrdie.com/a");
    expect(citationHref({ url: "javascript:alert(1)", domain: "byrdie.com" })).toBeNull();
  });
});

describe("EngineLabel", () => {
  it("shows the engine name with via the API", () => {
    render(<EngineLabel model="chatgpt" />);
    const label = screen.getByTestId("engine-label");
    expect(label.textContent).toContain("ChatGPT");
    expect(label.textContent).toContain(VIA);
  });
});

describe("CitationList", () => {
  it("renders each citation as an external anchor with the right href and rel", () => {
    render(<CitationList citations={[{ title: "Byrdie", domain: "byrdie.com", url: "https://byrdie.com/a" }, { title: "Allure", domain: "allure.com" }]} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://byrdie.com/a", "https://allure.com/"]);
    for (const a of links) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    }
  });

  it("does not link a javascript: URL and still shows the citation as text", () => {
    render(<CitationList citations={[{ title: "Bad", domain: "bad.example", url: "javascript:alert(1)" }]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/Bad/).textContent).toContain("bad.example");
  });
});

const withUrl: Answer[] = [
  { ...ANSWERS[0], id: "x1", sentiment: "positive", text: "Answer one", citations: [{ title: "Byrdie", domain: "byrdie.com", url: "https://byrdie.com/a" }] },
  { ...ANSWERS[0], id: "x2", sentiment: "negative", model: "claude", text: "Answer two", citations: [{ title: "Bad", domain: "bad.example", url: "javascript:alert(1)" }] },
];

describe("every render path that shows an engine answer", () => {
  it("Responses: label on every card, citations are anchors, javascript: is not linked", () => {
    render(<ResponsesView answers={withUrl} />);
    expectLabelled(2);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://byrdie.com/a"]);
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("Sentiment praise and criticism quotes carry the engine label", () => {
    render(<SentimentView answers={withUrl} isSample={false} />);
    const quotes = screen.getAllByText(/Answer (one|two)/);
    expect(quotes.length).toBe(2);
    for (const q of quotes) {
      const card = q.closest("blockquote")!;
      expect(within(card).getByTestId("engine-label").textContent).toContain(VIA);
    }
  });

  it("Mention runs carry the engine label", () => {
    render(<MentionRuns promptId={ANSWERS[0].promptId} />);
    const n = ANSWERS.filter((a) => a.promptId === ANSWERS[0].promptId).length;
    expectLabelled(n);
  });

  it("Board responses widget carries the engine label", () => {
    render(<BoardWidget id="responses" />);
    expectLabelled(1);
  });

  it("Board sentiment quotes widget carries the engine label", () => {
    render(<BoardWidget id="sentiment-quotes" />);
    expectLabelled(1);
  });

  it("keeps the sample responses citations clickable", () => {
    render(<ResponsesView answers={ANSWERS.slice(0, 1)} />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://byrdie.com/");
  });
});

describe("no render path can skip the label", () => {
  it("every component that draws Answer text uses EngineLabel from the shared module", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
      );
    const users = walk("src")
      .filter((f) => !f.endsWith("engine-answer.tsx"))
      .filter((f) => {
        const src = readFileSync(f, "utf8");
        return /\b(ANSWERS|Answer)\b/.test(src) && src.includes("@/lib/dashboard/content") && /\.text\b/.test(src);
      });
    expect(users.length).toBeGreaterThanOrEqual(4);
    for (const f of users) {
      expect(readFileSync(f, "utf8"), f).toMatch(/import \{[^}]*\bEngineLabel\b[^}]*\} from "\.\/engine-answer"/);
    }
  });

  it("every component that draws citation URLs links them through the shared ExternalLink", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
      );
    const users = walk("src").filter((f) => {
      const src = readFileSync(f, "utf8");
      return src.includes("CITATION_URLS") && /\.url\b/.test(src);
    });
    expect(users).toContain(join("src", "components", "dashboard", "board-widgets-sources.tsx"));
    for (const f of users) {
      expect(readFileSync(f, "utf8"), f).toMatch(/import \{[^}]*\bExternalLink\b[^}]*\} from "\.\/engine-answer"/);
    }
  });
});
