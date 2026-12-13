import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DigestCard } from "@/components/dashboard/digest-card";
import { AppError } from "@/components/app/states/AppError";
import { EmptyState } from "@/components/app/states/EmptyState";

// B10 (issue #246, qa on PR #255). `buttonVariants` is a bare cva, so passing `className` into it does not merge:
// the base `border-transparent` and the outline `border-border` both land on the link and the stylesheet order decides,
// which left "Manage watches" with no visible border. Links styled as buttons go through `cn()` (tailwind-merge) and
// carry data-slot="button", so neither the global azure link rule nor the `.dash`/`.studio` link reset recolours them.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

function classes(el: HTMLElement) {
  return el.className.split(/\s+/);
}

describe("links styled as buttons", () => {
  it("Manage watches keeps the outline border and is marked as a button", () => {
    render(<DigestCard />);
    const link = screen.getByRole("link", { name: "Manage watches" });
    expect(classes(link)).toContain("border-border");
    expect(classes(link)).not.toContain("border-transparent");
    expect(link.getAttribute("data-slot")).toBe("button");
  });

  it("an empty state's link action keeps the outline border and is marked as a button", () => {
    render(<EmptyState title="No data yet" action={{ label: "Add a competitor", href: "/dashboard/settings/competitors" }} />);
    const link = screen.getByRole("link", { name: "Add a competitor" });
    expect(classes(link)).toContain("border-border");
    expect(classes(link)).not.toContain("border-transparent");
    expect(link.getAttribute("data-slot")).toBe("button");
  });

  it("the app error's Back to Ask link is marked as a button", () => {
    render(<AppError message="The page could not load." retry={() => {}} />);
    expect(screen.getByRole("link", { name: "Back to Ask" }).getAttribute("data-slot")).toBe("button");
  });
});
