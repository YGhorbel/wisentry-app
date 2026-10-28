import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StartupInput } from "@/components/landing/StartupInput";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StartupInput (parked component)", () => {
  it("shows an inline error for an invalid URL", () => {
    render(<StartupInput />);
    const input = screen.getByLabelText("Your startup website");
    fireEvent.change(input, { target: { value: "not a url" } });
    fireEvent.click(screen.getByRole("button", { name: "Discover my audience" }));
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("f-url-err")?.textContent).toMatch(/\S/);
  });

  it("valid submit shows the not-available message and calls no network", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<StartupInput />);
    fireEvent.change(screen.getByLabelText("Your startup website"), {
      target: { value: "https://example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discover my audience" }));
    expect(
      screen.getByText("The live report is not available yet. Nothing was sent or saved."),
    ).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("toggles to the manual description form", () => {
    render(<StartupInput />);
    const toggle = screen.getByRole("button", { name: /No website yet/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById("mode-manual")?.hidden).toBe(false);
    expect(screen.getByLabelText("Short description")).toBeTruthy();
  });
});
