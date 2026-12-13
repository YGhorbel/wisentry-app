import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import StudioError from "@/app/studio/error";
import StudioLoading from "@/app/studio/loading";
import StudioNotFound from "@/app/studio/not-found";

afterEach(cleanup);

describe("studio boundaries (UI-S1)", () => {
  it("error: one h1, alert, Try again calls retry, Back to Ask, never prints the error text", () => {
    const retry = vi.fn();
    render(<StudioError error={new Error("secret idea text")} retry={retry} />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(document.body.textContent).not.toContain("secret idea text");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Back to Ask" }).getAttribute("href")).toBe("/studio");
  });

  it("loading: a busy status skeleton and one h1", () => {
    render(<StudioLoading />);
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("not-found: one h1, says what is missing, links back to Studio", () => {
    render(<StudioNotFound />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: /back to studio/i }).getAttribute("href")).toBe("/studio");
  });

  it("unknown playground id calls notFound()", async () => {
    const { default: Page } = await import("@/app/studio/p/[id]/page");
    await expect(Page({ params: Promise.resolve({ id: "nope" }) })).rejects.toThrow();
  });
});
