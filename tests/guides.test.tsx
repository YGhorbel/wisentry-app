import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import GuidesPage from "@/app/guides/page";
import GuidePage, { generateMetadata, generateStaticParams } from "@/app/guides/[slug]/page";
import { GuideIndex } from "@/components/guides/GuideIndex";
import { getGuide, getGuides, parseGuide, readMinutes } from "@/lib/guides";

const SLUG = "real-demand-signal-vs-noise";
let dir = "";

const file = (fm: string, body = "Some body text.") => `---\n${fm}\n---\n\n${body}\n`;

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  } as unknown as typeof IntersectionObserver;

  dir = fs.mkdtempSync(path.join(os.tmpdir(), "guides-"));
  fs.writeFileSync(path.join(dir, "older.md"), file("title: Older\nsummary: Old one.\ntopic: Basics\ndate: 2026-01-05"));
  fs.writeFileSync(path.join(dir, "newer.md"), file('title: Newer\nsummary: New one.\ntopic: Validation\ndate: "2026-10-20"'));
  fs.writeFileSync(path.join(dir, "hidden.md"), file("title: Hidden\nsummary: Draft.\ntopic: X\ndate: 2026-12-01\ndraft: true"));
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(cleanup);

describe("guides loader", () => {
  it("parses front matter and renders markdown", () => {
    const g = parseGuide("demo", file("title: Demo\nsummary: Sum.\ntopic: Validation\ndate: 2026-11-01", "# Top\n\n| A | B |\n|---|---|\n| 1 | 2 |"));
    expect(g).toMatchObject({ slug: "demo", title: "Demo", summary: "Sum.", topic: "Validation", date: "2026-11-01", draft: false });
    expect(g.html).not.toContain("<h1");
    expect(g.html).toContain("<h2");
    expect(g.html).toMatch(/<div class="gd-table"[^>]*><table>/);
  });

  it("computes read time at ~220 wpm, minimum 1", () => {
    expect(readMinutes("one two three")).toBe(1);
    expect(readMinutes(Array(660).fill("word").join(" "))).toBe(3);
  });

  it("throws with the filename when title or summary is missing", () => {
    expect(() => parseGuide("x", file("summary: S\ndate: 2026-11-01"), "x.md")).toThrow(/x\.md.*title/);
    expect(() => parseGuide("y", file("title: T\ndate: 2026-11-01"), "y.md")).toThrow(/y\.md.*summary/);
  });

  it("hides drafts and sorts newest first", () => {
    expect(getGuides(dir).map((g) => g.slug)).toEqual(["newer", "older"]);
    expect(getGuide("hidden", dir)).toBeNull();
    expect(getGuide("../etc", dir)).toBeNull();
    expect(getGuide("older", dir)?.title).toBe("Older");
  });

  it("publishes the repo guide", () => {
    expect(getGuide(SLUG)?.title).toMatch(/demand signal/i);
    expect(generateStaticParams()).toContainEqual({ slug: SLUG });
  });
});

describe("guides pages", () => {
  it("index renders one h1 and a card for the guide", () => {
    const { container } = render(GuidesPage());
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const link = screen.getByRole("link", { name: getGuide(SLUG)!.title });
    expect(link.getAttribute("href")).toBe(`/guides/${SLUG}`);
    expect(container.textContent).toMatch(/min read/);
    expect(container.textContent).not.toMatch(/\$|revnu/i);
    // Shared shell: header anchors lead back home, final CTA is present.
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Sources" }).getAttribute("href")).toBe("/#sources");
    expect(within(nav).getByRole("link", { name: /guides/i }).getAttribute("href")).toBe("/guides");
    const final = document.getElementById("final-cta") as HTMLElement;
    expect(within(final).getByRole("link", { name: "Start now" }).getAttribute("href")).toBe("/#sources");
  });

  it("index shows an empty state with no guides", () => {
    render(<GuideIndex guides={[]} />);
    expect(screen.getByText(/no guides yet/i)).toBeTruthy();
  });

  it("post page renders one h1 and the article", async () => {
    const { container } = render(await GuidePage({ params: Promise.resolve({ slug: SLUG }) }));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const article = screen.getByRole("article");
    expect(within(article).getByRole("heading", { level: 2, name: "The five checks" })).toBeTruthy();
    expect(within(article).getByRole("table")).toBeTruthy();
    expect(within(article).getAllByRole("link", { name: /back to guides/i })[0].getAttribute("href")).toBe("/guides");
    expect(container.textContent).not.toMatch(/\$|revnu/i);
    expect(document.getElementById("final-cta")).toBeTruthy();
  });

  it("post metadata uses the guide title and summary", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: SLUG }) });
    expect(meta.title).toBe(`${getGuide(SLUG)!.title} | Wisentry`);
    expect(meta.description).toBe(getGuide(SLUG)!.summary);
  });

  it("unknown slug is not found", async () => {
    await expect(GuidePage({ params: Promise.resolve({ slug: "nope" }) })).rejects.toThrow();
  });
});
