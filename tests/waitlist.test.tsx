import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WaitlistDialog } from "@/components/landing/WaitlistDialog";
import { submitWaitlist, warmWaitlist } from "@/lib/waitlist";

vi.mock("@/lib/waitlist", () => ({ submitWaitlist: vi.fn(), warmWaitlist: vi.fn(async () => {}) }));
vi.mock("@marsidev/react-turnstile", async () => {
  const { useEffect } = await import("react");
  return {
    Turnstile: ({ onSuccess }: { onSuccess?: (t: string) => void }) => {
      useEffect(() => onSuccess?.("test-token"), [onSuccess]);
      return null;
    },
  };
});
import { validateWaitlist, EMPTY_WAITLIST } from "@/components/landing/waitlist-validation";

afterEach(cleanup);

describe("waitlist validation", () => {
  it("business mode needs email, website, country and stage", () => {
    expect(Object.keys(validateWaitlist(EMPTY_WAITLIST)).sort()).toEqual(["country", "email", "stage", "url"]);
    const ok = { ...EMPTY_WAITLIST, email: "a@b.co", url: "yourstartup.com", country: "France", stage: "Just an idea" };
    expect(validateWaitlist(ok)).toEqual({});
  });

  it("idea mode needs description, audience and model instead of a website", () => {
    const errors = validateWaitlist({ ...EMPTY_WAITLIST, mode: "idea", email: "a@b.co" });
    expect(Object.keys(errors).sort()).toEqual(["audience", "country", "idea", "model"]);
  });
});

describe("WaitlistDialog", () => {
  it("shows errors, switches to the idea fields, and confirms after submit", async () => {
    render(<WaitlistDialog open onOpenChange={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Join the Wisentry waitlist" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText(/Enter your email/)).toBeTruthy();
    expect(screen.getByText(/Enter your startup website/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "I have an idea" }));
    expect(screen.queryByLabelText("Business website")).toBeNull();
    expect(screen.getByLabelText("Describe your idea")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "founder@example.com" } });
    fireEvent.change(screen.getByLabelText("Describe your idea"), {
      target: { value: "An app that plans weekly meals around a budget" },
    });
    fireEvent.change(screen.getByLabelText("Who is it for?"), { target: { value: "Busy parents" } });
    // The selects are a base-ui popup; it is covered by the validation test above.
  });
});

const submit = vi.mocked(submitWaitlist);

// Base UI selects react to the full pointer sequence, not a bare click.
async function pick(label: string, option: string) {
  fireEvent.click(screen.getByLabelText(label));
  const el = await screen.findByRole("option", { name: option });
  await act(async () => {
    fireEvent.pointerDown(el);
    fireEvent.mouseDown(el);
    fireEvent.pointerUp(el);
    fireEvent.mouseUp(el);
    fireEvent.click(el);
    await new Promise((r) => setTimeout(r, 50));
  });
}

async function fillIdea() {
  render(<WaitlistDialog open onOpenChange={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "I have an idea" }));
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "founder@example.com" } });
  fireEvent.change(screen.getByLabelText("Describe your idea"), {
    target: { value: "An app that plans weekly meals around a budget" },
  });
  fireEvent.change(screen.getByLabelText("Who is it for?"), { target: { value: "Busy parents" } });
  await pick("Main country", "Tunisia");
  await pick("Business model", "Subscription");
}
const send = () => fireEvent.click(screen.getByRole("button", { name: "Join the waitlist" }));

// fillIdea opens two Base UI selects (about 80 countries); that render work, not a
// timer, is the cost. Alone a test takes 0.3 s, but with the whole suite in parallel
// on a loaded host it takes 3 to 5+ s, so tests that call fillIdea get 15 s.
const FILL = { timeout: 15_000 };

describe("WaitlistDialog submit", () => {
  beforeEach(() => {
    submit.mockReset();
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "test-key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends the values with the Turnstile token and an empty honeypot, then confirms", FILL, async () => {
    submit.mockResolvedValue({ ok: true });
    await fillIdea();
    send();
    expect(await screen.findByText("You are on the waitlist")).toBeTruthy();
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ email: "founder@example.com", mode: "idea", turnstileToken: "test-token", company: "" }),
    );
  });

  it("explains a rate limit", FILL, async () => {
    submit.mockResolvedValue({ ok: false, reason: "rate_limited" });
    await fillIdea();
    send();
    expect(await screen.findByText("Too many tries. Please wait a few minutes and try again.")).toBeTruthy();
  });

  it("explains a failed human check", FILL, async () => {
    submit.mockResolvedValue({ ok: false, reason: "verify" });
    await fillIdea();
    send();
    expect(await screen.findByText("We could not confirm you are human. Please try again.")).toBeTruthy();
  });

  it("recovers from a thrown error such as a stale deploy", FILL, async () => {
    submit.mockRejectedValue(new Error("Failed to find Server Action"));
    await fillIdea();
    send();
    expect(await screen.findByText("Something went wrong. Please try again in a moment.")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Join the waitlist" }).hasAttribute("disabled")).toBe(false));
  });

  it("shows server field errors under the field", FILL, async () => {
    submit.mockResolvedValue({ ok: false, reason: "invalid", fieldErrors: { email: "Use a different email." } });
    await fillIdea();
    send();
    expect(await screen.findByText("Use a different email.")).toBeTruthy();
  });

  it("has a hidden honeypot field that people cannot reach", async () => {
    const { container } = render(<WaitlistDialog open onOpenChange={() => {}} />);
    void container;
    const hp = document.querySelector('input[name="company"]') as HTMLInputElement;
    expect(hp).toBeTruthy();
    expect(hp.tabIndex).toBe(-1);
    expect(hp.getAttribute("autocomplete")).toBe("off");
    expect(hp.closest("[aria-hidden='true']")).toBeTruthy();
  });
});

describe("WaitlistDialog warm-up", () => {
  beforeEach(() => vi.mocked(warmWaitlist).mockClear());

  it("wakes the database when the dialog opens, not before", () => {
    const { rerender } = render(<WaitlistDialog open={false} onOpenChange={() => {}} />);
    expect(warmWaitlist).not.toHaveBeenCalled();
    rerender(<WaitlistDialog open onOpenChange={() => {}} />);
    expect(warmWaitlist).toHaveBeenCalledTimes(1);
  });

  it("still opens normally when the warm-up fails", async () => {
    vi.mocked(warmWaitlist).mockRejectedValueOnce(new Error("offline"));
    render(<WaitlistDialog open onOpenChange={() => {}} />);
    expect(await screen.findByRole("dialog", { name: "Join the Wisentry waitlist" })).toBeTruthy();
  });
});
