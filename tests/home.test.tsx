import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Home, { metadata } from "@/app/page";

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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Each test renders the full landing page (~0.5-1s idle); under a loaded full run the 5s default flaked.
describe("landing page", { timeout: 15000 }, () => {
  it("renders exactly one h1", () => {
    render(<Home />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("never mentions the old name and has no price text", () => {
    const { container } = render(<Home />);
    expect(container.innerHTML).not.toMatch(/revnu/i);
    expect(container.textContent).not.toMatch(/\$/);
  });

  it("shows the brand name only as images outside the footer copyright and phone sample", () => {
    const { container } = render(<Home />);
    const visible = ["footer", ".lp-final-phone"].reduce(
      (text, sel) => text.replace(container.querySelector(sel)?.textContent ?? "", ""),
      container.textContent ?? "",
    );
    expect(visible).not.toMatch(/wisentry/i);
    expect(visible).not.toMatch(/\blogo\b/i);
    const imgs = Array.from(
      container.querySelectorAll<HTMLImageElement>('img[alt="Wisentry"]'),
    ).filter((i) => /wisentry-wordmark-(white|azure)\.svg/.test(i.getAttribute("src") ?? ""));
    expect(imgs.length).toBeGreaterThan(1);
    const sections = new Set(imgs.map((i) => i.closest("section")?.id));
    expect(sections.size).toBeGreaterThan(1);
  });

  it("header and footer show the full logo image", () => {
    render(<Home />);
    const header = screen.getByRole("banner");
    const footer = screen.getByRole("contentinfo");
    expect(header.querySelector('img[src$="wisentry-logo-azure.svg"]')).toBeTruthy();
    expect(footer.querySelector('img[src$="wisentry-logo-white.svg"]')).toBeTruthy();
  });

  it("metadata title and site name use the brand name", () => {
    expect(String(metadata.title)).toContain("Wisentry");
    expect(String(metadata.openGraph?.title)).toContain("Wisentry");
    expect(JSON.stringify(metadata)).not.toMatch(/\blogo\b/);
  });

  it("nav has Home, Sources and one CTA, and no other site links", () => {
    render(<Home />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Home" }).getAttribute("href")).toBe("#hero");
    expect(within(nav).queryByRole("link", { name: "Solutions" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Sources" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "FAQ" }).getAttribute("href")).toBe("/faqs");
    expect(within(nav).queryByText("Soon")).toBeNull();
    expect(within(nav).queryByText(/md files/i)).toBeNull();
    expect(within(nav).getByRole("link", { name: /guides/i }).getAttribute("href")).toBe("/guides");
    expect(within(nav).getByRole("link", { name: /blog/i }).getAttribute("href")).toBe("/blog");
    expect(within(nav).getByRole("link", { name: /use cases/i }).getAttribute("href")).toBe("/use-cases");
    expect(within(nav).getByRole("link", { name: "Sources" }).getAttribute("href")).toBe("#sources");
    for (const name of [/community/i, /pricing/i, /features/i, /about/i]) {
      expect(within(nav).queryByRole("link", { name })).toBeNull();
    }
    expect(screen.getAllByRole("link", { name: "Wisentry home" }).length).toBeGreaterThan(0);
  });

  // LAUNCH: restore "Get started" + "Book a demo" assertions when the buttons are uncommented.
  it("hero has a Start now button and no URL input", () => {
    render(<Home />);
    const hero = document.getElementById("hero") as HTMLElement;
    expect(within(hero).getByRole("button", { name: "Start now" })).toBeTruthy();
    expect(within(hero).queryByRole("link", { name: "Book a demo" })).toBeNull();
    expect(screen.queryByText("Discover my audience")).toBeNull();
    expect(screen.queryByLabelText("Your startup website")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Start now" }).length).toBeGreaterThanOrEqual(3);
  });

  it("final CTA shows the Start now button", () => {
    render(<Home />);
    const final = document.getElementById("final-cta") as HTMLElement;
    expect(within(final).getByRole("button", { name: "Start now" })).toBeTruthy();
    expect(final.textContent).not.toMatch(/enter your website|no account needed/i);
  });

  it("shows the sources hub in place of the sample report and examples", () => {
    const { container } = render(<Home />);
    const section = document.getElementById("sources") as HTMLElement;
    expect(section).toBeTruthy();
    expect(within(section).getByRole("heading", { level: 2 }).textContent).toMatch(/Skip the\s*months/);
    const hub = within(section).getByRole("img", { name: /public conversations on .*Reddit.*Discord/ });
    expect(hub.querySelector('img[src$="wisentry-symbol-azure.svg"]')).toBeTruthy();
    expect(hub.querySelectorAll(".lp-node").length).toBe(13); // 12 channels + the Wisentry symbol
    expect(document.getElementById("sample-report")).toBeNull();
    expect(document.getElementById("examples")).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/Market intelligence brief|Example startup/);
  });

  it("shows the three jobs", () => {
    render(<Home />);
    const jobs = document.getElementById("how-it-works") as HTMLElement;
    expect(within(jobs).getByRole("heading", { level: 2 }).textContent).toMatch(/Real conversations\s*in/);
    expect(within(jobs).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Find your people",
      "Hear what they say",
      "Pick your next step",
    ]);
  });

  it("says who it is for, with three sample personas", () => {
    render(<Home />);
    const who = document.getElementById("who-its-for") as HTMLElement;
    expect(within(who).getByRole("heading", { level: 2 }).textContent).toMatch(/B2C\s*founders/);
    expect(who.querySelectorAll(".pe-card")).toHaveLength(3);
    expect(within(who).getByRole("button", { name: "Join them" })).toBeTruthy();
  });

  it("footer has no h2 titles and the four link groups", () => {
    render(<Home />);
    const footer = screen.getByRole("contentinfo");
    expect(footer.querySelectorAll("h2")).toHaveLength(0);
    for (const label of ["Product", "Company", "Resources", "Social Links"]) {
      expect(within(footer).getByText(label)).toBeTruthy();
    }
    expect(within(footer).getByRole("link", { name: "Privacy Policy" })).toBeTruthy();
  });
});
