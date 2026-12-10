import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthFrame, PendingSubmit } from "@/components/app/auth";

// B5 of the app redesign (issue #246, section 2.4): one frame for /signin and /signin/verify.
afterEach(cleanup);

describe("AuthFrame", () => {
  it("renders one h1, the brand logo linked to the home page, and the content inside one main", () => {
    render(
      <AuthFrame title="Sign in" description="A line under the heading.">
        <p>Body</p>
      </AuthFrame>,
    );
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Sign in"]);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByRole("main").id).toBe("main");
    const logo = screen.getByRole("img", { name: "Wisentry home" });
    expect(logo.getAttribute("src")).toContain("/brand/wisentry-logo-azure.svg");
    expect(logo.closest("a")!.getAttribute("href")).toBe("/");
    expect(screen.getByText("A line under the heading.")).toBeTruthy();
    expect(screen.getByText("Body")).toBeTruthy();
  });

  it("sits on the app tokens, not on hex values", () => {
    const { container } = render(<AuthFrame title="Sign in">x</AuthFrame>);
    const html = container.innerHTML;
    expect(html).toContain("--app-canvas");
    expect(html).toContain("--app-heading");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });
});

describe("PendingSubmit", () => {
  function Form() {
    return (
      <form method="post" action="/x">
        <PendingSubmit label="Email me a sign-in link" pendingLabel="Sending…" />
      </form>
    );
  }

  it("is a 44px submit button that is not busy before the form is sent", () => {
    render(<Form />);
    const button = screen.getByRole("button", { name: "Email me a sign-in link" });
    expect(button.getAttribute("type")).toBe("submit");
    expect(button.getAttribute("aria-busy")).not.toBe("true");
    expect(button.className).toContain("min-h-11");
  });

  it("turns busy on submit, says so to screen readers, and blocks a second submit", () => {
    const { container } = render(<Form />);
    const form = container.querySelector("form")!;
    expect(fireEvent.submit(form)).toBe(true);
    const button = screen.getByRole("button", { name: "Sending…" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(container.querySelector('[aria-live="polite"]')!.textContent).toBe("Sending…");
    expect(fireEvent.submit(form)).toBe(false);
  });

  it("is ready again when the page comes back from the back-forward cache", () => {
    const { container } = render(<Form />);
    fireEvent.submit(container.querySelector("form")!);
    const back = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(back, "persisted", { value: true });
    fireEvent(window, back);
    expect(screen.getByRole("button", { name: "Email me a sign-in link" }).getAttribute("aria-busy")).not.toBe("true");
  });
});
