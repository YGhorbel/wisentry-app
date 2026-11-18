import { describe, expect, it } from "vitest";
import { buildSeo } from "@/lib/dashboard/source/seo-compute";

const issue = (kind: string) => ({ kind, severity: "warning" as const, count: 3, pageUrls: [] as string[] });
const technical = (kind: string) =>
  buildSeo({ gsc: null, crawl: { origin: "https://x.example", finishedAt: "2026-11-17T10:00:00.000Z", pages: 3, capped: false, issues: [issue(kind)] } }).technical[0];

describe("audit issue copy from #85", () => {
  const cases: [string, string, string][] = [
    ["x_robots_noindex", "pages hidden from search by a server header", "Check the header is intended; remove it if the page should be listed."],
    ["x_robots_nofollow", "pages whose links are ignored by a server header", "Check the header is intended; remove it if the links should count."],
    ["hreflang_invalid", "pages with an invalid language tag", "Use a valid language code, such as en or en-GB."],
    ["hreflang_no_return", "pages whose language pair does not link back", "Add the matching link on the other language page."],
    ["image_alt_missing", "pages with images missing alt text", "Add a short description to each meaningful image."],
  ];
  it.each(cases)("%s has its approved title and action", (kind, title, action) => {
    const t = technical(kind);
    expect(t.title).toBe(`3 ${title}`);
    expect(t.action).toBe(action);
  });
  it("keeps the existing copy for older kinds", () => {
    expect(technical("title_missing").action).toBe("Add a unique title to each page.");
  });
});
