import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import BlogPage from "@/app/blog/page";
import BlogPostPage, { generateStaticParams as blogParams } from "@/app/blog/[slug]/page";
import FaqPage from "@/app/faqs/page";
import { FAQ_GROUPS, faqJsonLd } from "@/app/faqs/faq-data";
import UseCasesPage from "@/app/use-cases/page";
import UseCasePage, { generateStaticParams as caseParams } from "@/app/use-cases/[slug]/page";
import { blog } from "@/lib/blog";
import { createCollection } from "@/lib/collection";
import { useCases } from "@/lib/use-cases";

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
});

afterEach(cleanup);

describe.each([
  ["blog", blog],
  ["use cases", useCases],
])("%s content", (_name, col) => {
  it("every published file has valid front matter and follows the site copy rules", () => {
    const entries = col.list();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(`${e.title} ${e.summary} ${e.html}`).not.toMatch(/revnu|\$\d/i);
      expect(e.html).not.toMatch(/<script|<iframe|\son\w+=/i);
    }
  });
});

describe("collection loader", () => {
  const make = (files: Record<string, string>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "col-"));
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
    return dir;
  };
  const col = createCollection("x", "Thing", "Default");

  it("hides drafts, sorts newest first, defaults the topic", () => {
    const dir = make({
      "a.md": "---\ntitle: A\nsummary: a\ndate: 2026-01-01\n---\nBody",
      "b.md": "---\ntitle: B\nsummary: b\ndate: 2026-02-01\n---\nBody",
      "c.md": "---\ntitle: C\nsummary: c\ndate: 2026-03-01\ndraft: true\n---\nBody",
    });
    expect(col.list(dir).map((e) => e.slug)).toEqual(["b", "a"]);
    expect(col.get("c", dir)).toBeNull();
    expect(col.get("a", dir)?.topic).toBe("Default");
  });

  it("throws naming the file for bad front matter or filename", () => {
    expect(() => col.parse("n", "---\nsummary: s\ndate: 2026-01-01\n---\nx", "n.md")).toThrow(/Thing "n.md".*title/);
    expect(() => col.parse("n", "---\ntitle: t\nsummary: s\ndate: soon\n---\nx", "n.md")).toThrow(/date/);
    expect(() => col.list(make({ "Bad Name.md": "---\ntitle: t\nsummary: s\ndate: 2026-01-01\n---\nx" }))).toThrow(/filename/);
  });

  it("demotes body h1 to h2 and rejects unsafe slugs", () => {
    const e = col.parse("n", "---\ntitle: t\nsummary: s\ndate: 2026-01-01\n---\n# Inner", "n.md");
    expect(e.html).toContain("<h2");
    expect(col.get("../etc")).toBeNull();
  });
});

describe("pages", () => {
  it("blog index has one h1 and links to posts", () => {
    render(<BlogPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const first = blog.list()[0];
    expect(screen.getByRole("link", { name: first.title }).getAttribute("href")).toBe(`/blog/${first.slug}`);
  });

  it("blog and use case cards show a known decorative cover", () => {
    const { container, unmount } = render(<BlogPage />);
    const covers = Array.from(container.querySelectorAll(".gc"));
    expect(covers).toHaveLength(blog.list().length);
    for (const c of covers) {
      expect(c.getAttribute("data-cover")).not.toBe("path");
      expect(c.classList.contains("gc--light")).toBe(true);
      expect(c.getAttribute("aria-hidden")).toBe("true");
    }
    unmount();
    const cases = Array.from(render(<UseCasesPage />).container.querySelectorAll(".gc"));
    expect(cases).toHaveLength(useCases.list().length);
    for (const c of cases) expect(c.getAttribute("data-cover")).not.toBe("path");
  });

  it("faq page has one h1, every question as an h3, and matching FAQPage data", () => {
    const { container } = render(<FaqPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const items = FAQ_GROUPS.flatMap((g) => g.items);
    // Collapsed answers stay in the DOM (hidden), so each question has its answer text in the page.
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(items.length);
    const ld = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld).toEqual(faqJsonLd());
    expect(ld.mainEntity).toHaveLength(items.length);
    const text = items.map((i) => `${i.q} ${i.a}`).join(" ");
    expect(text).not.toMatch(/revnu|\$|placeholder/i);
    for (const i of items) if (i.more) expect(screen.getByRole("link", { name: new RegExp(i.more.label), hidden: true }).getAttribute("href")).toBe(i.more.href);
  });

  it("use cases index lists every use case", () => {
    render(<UseCasesPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(useCases.list().length);
  });

  it("post pages render one h1 and static params match", async () => {
    const [{ slug }] = blogParams();
    render(await BlogPostPage({ params: Promise.resolve({ slug }) }));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    cleanup();
    const [{ slug: cs }] = caseParams();
    render(await UseCasePage({ params: Promise.resolve({ slug: cs }) }));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});
