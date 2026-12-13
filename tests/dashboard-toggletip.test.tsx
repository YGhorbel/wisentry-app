import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PageHeader } from "@/components/dashboard/chrome";

afterEach(cleanup);

const INFO = "Visibility counts runs that mention you.";

function renderHeader() {
  render(<PageHeader title="Mentions" subtitle="Where AI answers name you." info={INFO} />);
  return screen.getByRole("button", { name: "About Mentions" });
}

/** What a browser does for Enter or Space on a native button: the key, then a click. jsdom does not synthesise the click. */
function press(el: HTMLElement, key: "Enter" | " ") {
  fireEvent.keyDown(el, { key });
  fireEvent.click(el);
  fireEvent.keyUp(el, { key });
}

describe("dashboard info toggletip (issue #246 B8, A4)", () => {
  it("is a focusable native button outside the h1, so the heading name stays the title", () => {
    const button = renderHeader();
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    button.focus();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mentions");
    expect(button.closest("h1")).toBeNull();
  });

  it("starts closed and opens on Enter with the info text", async () => {
    const button = renderHeader();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(INFO)).toBeNull();
    button.focus();
    await act(async () => press(button, "Enter"));
    expect(await screen.findByText(INFO)).toBeTruthy();
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens on Space too", async () => {
    const button = renderHeader();
    button.focus();
    await act(async () => press(button, " "));
    expect(await screen.findByText(INFO)).toBeTruthy();
  });

  it("closes on Esc and returns focus to the button", async () => {
    const button = renderHeader();
    button.focus();
    await act(async () => press(button, "Enter"));
    await screen.findByText(INFO);
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    });
    await waitFor(() => expect(button.getAttribute("aria-expanded")).toBe("false"));
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("renders no button when there is no info", () => {
    render(<PageHeader title="Board" subtitle="Widgets you pinned." />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
