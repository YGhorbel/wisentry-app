import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

let query = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => query }));

import SigninPage, { metadata as signinMeta } from "@/app/signin/page";
import VerifyPage, { metadata as verifyMeta } from "@/app/signin/verify/page";
import { readFragment, VerifyForm } from "@/components/signin/VerifyForm";

const TOKEN = "A".repeat(43);

afterEach(() => { cleanup(); query = new URLSearchParams(); window.history.replaceState(null, "", "/"); });

describe("sign-in pages (D3)", () => {
  it("are noindex and send a referrer to our own site only (so the forms keep their Origin, A9), with one h1 each", () => {
    for (const m of [signinMeta, verifyMeta]) { expect(m.robots).toEqual({ index: false, follow: false }); expect(m.referrer).toBe("same-origin"); }
    const { unmount } = render(<SigninPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    unmount();
    render(<VerifyPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
  it("posts the email to the magic route and shows only fixed status text", () => {
    query = new URLSearchParams("error=<b>x</b>&next=/studio/runs");
    const { container, unmount } = render(<SigninPage />);
    const form = container.querySelector("form")!;
    expect(form.getAttribute("action")).toBe("/api/auth/magic");
    expect(form.getAttribute("method")).toBe("post");
    expect((container.querySelector('input[name="next"]') as HTMLInputElement).value).toBe("/studio/runs");
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    query = new URLSearchParams("sent=1");
    render(<SigninPage />);
    expect(screen.getByRole("status").textContent).toMatch(/Check your email/);
  });
  it("reads the token from the fragment, clears it from the address bar, and asks for one click", async () => {
    window.history.replaceState(null, "", `/signin/verify#token=${TOKEN}&next=/onboarding`);
    const { container } = render(<VerifyPage />);
    await screen.findByRole("button", { name: "Sign in to Wisentry" });
    expect(container.querySelector("form")!.getAttribute("action")).toBe("/api/auth/verify");
    expect((container.querySelector('input[name="token"]') as HTMLInputElement).value).toBe(TOKEN);
    expect(window.location.hash).toBe("");
  });
  it("rejects a missing or malformed token", async () => {
    expect(readFragment("#token=short")).toBeNull();
    expect(readFragment("")).toBeNull();
    expect(readFragment(`#token=${TOKEN}`)).toEqual({ token: TOKEN, next: "" });
    window.history.replaceState(null, "", "/signin/verify");
    render(<VerifyPage />);
    expect(await screen.findByText(/not complete/)).toBeTruthy();
  });
});

// B5 of the app redesign (issue #246, sections 2.2, 2.4 and 2.5): the AuthFrame, labelled fields, alert and status roles.
describe("sign-in pages in the AuthFrame (B5)", () => {
  it("both pages show the brand logo, linked home, with a text alternative", () => {
    for (const Page of [SigninPage, VerifyPage]) {
      const { unmount } = render(<Page />);
      const logo = screen.getByRole("img", { name: "Wisentry home" });
      expect(logo.getAttribute("src")).toContain("/brand/wisentry-logo-azure.svg");
      expect(logo.closest("a")!.getAttribute("href")).toBe("/");
      unmount();
    }
  });

  it("labels the email field, types it for email, and says how sign-in works", () => {
    render(<SigninPage />);
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    expect(email.type).toBe("email");
    expect(email.getAttribute("autocomplete")).toBe("email");
    expect(email.required).toBe(true);
    expect(email.className).toContain("text-base");
    expect(email.className).toContain("--app-border-input");
    const hint = document.getElementById(email.getAttribute("aria-describedby")!.split(" ").at(-1)!)!;
    expect(hint.textContent).toBe("We email you a sign-in link. No password.");
    expect(email.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Email me a sign-in link" })).toBeTruthy();
  });

  it("shows an error as an alert above the field, tied to it, with the field marked invalid", () => {
    query = new URLSearchParams("error=invalid_email");
    const { container } = render(<SigninPage />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Enter a valid email address.");
    const email = screen.getByLabelText("Email");
    expect(email.getAttribute("aria-describedby")!.split(" ")).toContain(alert.id);
    expect(email.getAttribute("aria-invalid")).toBe("true");
    expect(alert.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(email);
    expect(container.querySelector("form")).not.toBeNull();
  });

  it("does not mark the field invalid when the failure is on our side", () => {
    query = new URLSearchParams("error=unavailable");
    render(<SigninPage />);
    expect(screen.getByRole("alert").textContent).toContain("not available right now");
    expect(screen.getByLabelText("Email").getAttribute("aria-invalid")).toBeNull();
  });

  it("offers a new link when the emailed one has expired", () => {
    query = new URLSearchParams("error=link_invalid");
    render(<SigninPage />);
    expect(screen.getByRole("alert").textContent).toContain("expired or was already used");
    expect(screen.getByRole("button", { name: "Send a new link" })).toBeTruthy();
  });

  it("replaces the form with a check-your-email status and a way to use a different email", () => {
    query = new URLSearchParams("sent=1");
    const { container } = render(<SigninPage />);
    expect(screen.getByRole("status").textContent).toMatch(/Check your email/);
    expect(container.querySelector("form")).toBeNull();
    expect(screen.getByRole("link", { name: "Use a different email" }).getAttribute("href")).toBe("/signin");
    // The global link colour (globals.css) skips data-slot="button"; without it the label turns link-blue on the button.
    expect(screen.getByRole("link", { name: "Use a different email" }).getAttribute("data-slot")).toBe("button");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the pending state while the link is being sent", () => {
    const { container } = render(<SigninPage />);
    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByRole("button", { name: "Sending…" }).getAttribute("aria-busy")).toBe("true");
  });

  it("announces the link check as a status (the first paint, before the fragment is read)", () => {
    const html = renderToStaticMarkup(<VerifyForm />);
    expect(html).toContain('role="status"');
    expect(html).toContain("Checking your link…");
  });

  it("an incomplete link is an alert with a way to send a new link", async () => {
    window.history.replaceState(null, "", "/signin/verify");
    render(<VerifyPage />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This link is not complete.");
    expect(screen.getByRole("link", { name: "Send a new link" }).getAttribute("href")).toBe("/signin");
    expect(screen.getByRole("link", { name: "Send a new link" }).getAttribute("data-slot")).toBe("button");
  });

  it("the one-click verify button shows the pending state on submit", async () => {
    window.history.replaceState(null, "", `/signin/verify#token=${TOKEN}`);
    const { container } = render(<VerifyPage />);
    await screen.findByRole("button", { name: "Sign in to Wisentry" });
    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByRole("button", { name: "Signing in…" }).getAttribute("aria-busy")).toBe("true");
  });

  it("keeps a good link under StrictMode, where dev runs the effect twice and the first run clears the fragment", async () => {
    window.history.replaceState(null, "", `/signin/verify#token=${TOKEN}`);
    const { container } = render(<StrictMode><VerifyPage /></StrictMode>);
    await screen.findByRole("button", { name: "Sign in to Wisentry" });
    expect((container.querySelector('input[name="token"]') as HTMLInputElement).value).toBe(TOKEN);
    expect(window.location.hash).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
