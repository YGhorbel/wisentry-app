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
  const texts: [string, string, string][] = [
    ["http_error", "Page errors", "The page did not load, so visitors and search engines cannot see it."],
    ["broken_link", "Broken links", "A link on your site points to a page that does not load, which sends visitors to a dead end."],
    ["redirect_chain", "Redirect chains", "The link passes through two or more redirects before the page, which slows it down."],
    ["noindex", "Hidden from search", "This page tells search engines not to list it. Fine if intended, a problem if not."],
    ["title_missing", "Missing title", "The page has no title, so search results have nothing clear to show for it."],
    ["title_duplicate", "Duplicate titles", "Several pages share one title, so search engines and people cannot tell them apart."],
    ["title_too_short", "Short title", "The title is under 30 characters, so it may not say what the page is about."],
    ["title_too_long", "Long title", "The title is over 60 characters, so search results may cut it off."],
    ["description_missing", "Missing description", "The page has no meta description, so search engines pick the snippet text for you."],
    ["description_duplicate", "Duplicate descriptions", "Several pages share one meta description, so their search snippets look the same."],
    ["description_too_short", "Short description", "The description is under 70 characters, so it may not explain the page."],
    ["description_too_long", "Long description", "The description is over 160 characters, so search results may cut it off."],
    ["canonical_missing", "Missing canonical", "The page does not name its main address, so search engines have to guess when copies exist."],
    ["canonical_elsewhere", "Canonical points away", "The page names a different address as its main one, so search engines may list that one instead."],
    ["h1_missing", "Missing H1", "The page has no main heading, so visitors and search engines miss its topic."],
    ["h1_multiple", "Several H1s", "The page has more than one main heading, which blurs what it is about."],
    ["sitemap_missing", "Missing sitemap", "No sitemap was found, so search engines have no list of your pages to work from."],
    ["x_robots_noindex", "Hidden by header", "The server sends a header telling search engines not to list this page, even if the page itself looks fine."],
    ["x_robots_nofollow", "Links not followed", "The server sends a header telling search engines to ignore the links on this page."],
    ["hreflang_invalid", "Invalid language tag", "A language or region code on this page is not valid, so search engines may ignore it."],
    ["hreflang_no_return", "Missing return link", "This page points to another language version, but that page does not point back, so the pair may be ignored."],
    ["image_alt_missing", "Images without alt text", "Some images have no alt text, so screen readers and search engines cannot tell what they show."],
  ];
  it.each(texts)("%s carries its label and help text from #85", (kind, label, help) => {
    const t = technical(kind);
    expect(t.label).toBe(label);
    expect(t.help).toBe(help);
  });
  it("leaves label and help unset for an unknown kind", () => {
    const t = technical("brand_new_kind");
    expect(t.label).toBeUndefined();
    expect(t.help).toBeUndefined();
  });
});
