import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SourcedState } from "@/components/dashboard/sourced-state";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  refresh.mockClear();
});

const err = (code: "unavailable" | "bad_data" | "rate_limited") =>
  ({ status: "error", mode: "live", code }) as const;

describe("SourcedState retry without onRetry (server-rendered sections)", () => {
  it.each(["unavailable", "bad_data"] as const)("%s: Try again refreshes the route once", (code) => {
    render(<SourcedState value={err(code)}>{() => null}</SourcedState>);
    const btn = screen.getByRole("button", { name: "Try again" });
    expect(btn.className).toContain("min-h-11");
    fireEvent.click(btn);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("an explicit onRetry wins over refresh", () => {
    const onRetry = vi.fn();
    render(
      <SourcedState value={err("unavailable")} onRetry={onRetry}>
        {() => null}
      </SourcedState>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("rate_limited shows no button", () => {
    render(<SourcedState value={err("rate_limited")}>{() => null}</SourcedState>);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
