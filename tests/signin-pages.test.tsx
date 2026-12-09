import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let query = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => query }));

import SigninPage, { metadata as signinMeta } from "@/app/signin/page";
import VerifyPage, { metadata as verifyMeta } from "@/app/signin/verify/page";
import { readFragment } from "@/components/signin/VerifyForm";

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
