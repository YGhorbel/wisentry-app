import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { StudioHomeFromUrl } from "@/components/studio/StudioHomeFromUrl";
import { cleanPrefill, MAX_PREFILL } from "@/lib/studio/prefill";

let search = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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

const box = () => screen.getByLabelText("Your question") as HTMLTextAreaElement;

describe("studio ?q= prefill", () => {
  it("trims and caps the value, and ignores empty input", () => {
    expect(cleanPrefill("  hello  ")).toBe("hello");
    expect(cleanPrefill("a".repeat(MAX_PREFILL + 50))).toHaveLength(MAX_PREFILL);
    expect(cleanPrefill("   ")).toBe("");
    expect(cleanPrefill(null)).toBe("");
  });

  it("prefills the composer from q without sending", () => {
    search = "q=" + encodeURIComponent("Who are my rivals?");
    render(<StudioHomeFromUrl />);
    expect(box().value).toBe("Who are my rivals?");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps markup as plain text", () => {
    search = "q=" + encodeURIComponent("<img src=x onerror=alert(1)>");
    const { container } = render(<StudioHomeFromUrl />);
    expect(box().value).toBe("<img src=x onerror=alert(1)>");
    expect(container.querySelector("img")).toBeNull();
  });

  it("leaves the composer empty when q is empty or absent", () => {
    search = "q=%20%20";
    render(<StudioHomeFromUrl />);
    expect(box().value).toBe("");
  });
});
