import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import Features from "@/app/features/page";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

function renderAll() {
  return render(
    <>
      <Header />
      <main>
        <Features />
      </main>
      <Footer />
    </>,
  );
}

describe("features page", () => {
  it("renders exactly one h1", () => {
    renderAll();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("has the key section headings", () => {
    renderAll();
    for (const name of [
      "See the platforms and countries your users are on.",
      "Know how prospective users are likely to react.",
      "Start with your website, or just describe it.",
      "See a preview now. Get the full report with a free account.",
      "Free to use. Share it to unlock more.",
      "Find out where your users are.",
    ]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy();
    }
  });

  it("keeps placeholders, Sample badges and the coming-soon note", () => {
    const { container } = renderAll();
    expect(container.textContent).toContain("[PLACEHOLDER: sample data]");
    expect(container.textContent).toContain("[PLACEHOLDER: preview limits]");
    expect(screen.getAllByText("Sample").length).toBeGreaterThanOrEqual(5);
    expect(screen.getAllByText("Preview is coming soon").length).toBeGreaterThan(0);
  });

  it("hero CTAs target the preview and the how-it-works section", () => {
    const { container } = renderAll();
    expect(container.querySelector('a[href="#how-it-works"]')).toBeTruthy();
    expect(container.querySelector("#how-it-works")).toBeTruthy();
  });

  it("never mentions the old name and has no price text", () => {
    const { container } = renderAll();
    expect(container.innerHTML).not.toMatch(/revnu/i);
    expect(container.textContent).not.toMatch(/\$/);
  });
});
