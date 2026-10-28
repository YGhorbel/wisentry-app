import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import Home, { metadata } from "@/app/page";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("landing page", () => {
  it("renders exactly one h1", () => {
    render(<Home />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("never mentions the old name and has no price text", () => {
    const { container } = render(<Home />);
    expect(container.innerHTML).not.toMatch(/revnu/i);
    expect(container.textContent).not.toMatch(/\$/);
  });

  it("shows the brand name only as images, never as visible text", () => {
    const { container } = render(<Home />);
    const visible = container.textContent ?? "";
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
    expect(header.querySelector('img[src$="wisentry-logo-white.svg"]')).toBeTruthy();
    expect(footer.querySelector('img[src$="wisentry-logo-white.svg"]')).toBeTruthy();
  });

  it("metadata title and site name use the brand name", () => {
    expect(String(metadata.title)).toContain("Wisentry");
    expect(String(metadata.openGraph?.title)).toContain("Wisentry");
    expect(JSON.stringify(metadata)).not.toMatch(/\blogo\b/);
  });

  it("nav has How it works, Sample report and one CTA, and no other site links", () => {
    render(<Home />);
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "How it works" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Sample report" })).toBeTruthy();
    for (const name of [/community/i, /pricing/i, /features/i, /about/i, /faq/i]) {
      expect(within(nav).queryByRole("link", { name })).toBeNull();
    }
    expect(screen.getAllByRole("link", { name: "Wisentry home" }).length).toBeGreaterThan(0);
  });

  it("hero has Get started and Book a demo links and no URL input", () => {
    render(<Home />);
    const hero = document.getElementById("hero") as HTMLElement;
    const start = within(hero).getByRole("link", { name: "Get started" });
    expect(start.getAttribute("href")).toBe("#sample-report");
    expect(within(hero).getByRole("link", { name: "Book a demo" }).getAttribute("href")).toBeTruthy();
    expect(screen.queryByText("Discover my audience")).toBeNull();
    expect(screen.queryByLabelText("Your startup website")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Get started" }).length).toBeGreaterThanOrEqual(3);
  });

  it("final CTA shows the same two buttons and is a valid Book a demo fallback target", () => {
    render(<Home />);
    const final = document.getElementById("final-cta") as HTMLElement;
    expect(within(final).getByRole("link", { name: "Get started" })).toBeTruthy();
    expect(within(final).getByRole("link", { name: "Book a demo" })).toBeTruthy();
    expect(final.textContent).not.toMatch(/enter your website|no account needed/i);
  });

  it("switches report tabs by click and arrow keys with roving tabindex", () => {
    render(<Home />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(5);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[0].tabIndex).toBe(0);
    expect(tabs[1].tabIndex).toBe(-1);
    fireEvent.click(tabs[2]);
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("tab-problems");
    fireEvent.keyDown(tabs[2], { key: "ArrowRight" });
    expect(tabs[3].getAttribute("aria-selected")).toBe("true");
    expect(tabs[3].tabIndex).toBe(0);
    expect(tabs[2].tabIndex).toBe(-1);
    expect(document.activeElement).toBe(tabs[3]);
  });

  it("lets you click an audience segment", () => {
    render(<Home />);
    const seg = screen.getByRole("button", { name: /Busy parents/ });
    expect(seg.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(seg);
    expect(seg.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { level: 3, name: "Busy parents" })).toBeTruthy();
  });

  it("example picker swaps the sample content", () => {
    render(<Home />);
    expect(screen.getByText("an AI fitness coach app for beginners training at home")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Personal finance app" }));
    expect(
      screen.getByText("a personal finance app that helps young adults budget without spreadsheets"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /First-job budgeters/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Compare potential markets" }));
    expect(screen.getAllByRole("tab")[3].getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(/Sample report updated: Personal finance app/)).toBeTruthy();
  });

  it("keeps SAMPLE labelling and separates the three evidence types", () => {
    const { container } = render(<Home />);
    expect(screen.getAllByText("Sample · illustrative").length).toBeGreaterThanOrEqual(1);
    expect(container.textContent).toContain("[SAMPLE");
    expect(container.textContent).not.toContain("[SAMPLE startup]");
    expect(container.textContent).not.toContain("[PLACEHOLDER");
    for (const l of ["Observed signal", "AI interpretation", "Hypothesis"]) {
      expect(screen.getAllByText(l).length).toBeGreaterThan(0);
    }
  });

  it("footer has no h2 titles and no legal links", () => {
    render(<Home />);
    const footer = screen.getByRole("contentinfo");
    expect(footer.querySelectorAll("h2")).toHaveLength(0);
    expect(within(footer).queryByText(/privacy|terms/i)).toBeNull();
    expect(within(footer).getByRole("link", { name: "How it works" })).toBeTruthy();
  });
});
