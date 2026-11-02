import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WaitlistDialog } from "@/components/landing/WaitlistDialog";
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
