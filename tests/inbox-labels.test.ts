// H21: the "wait" button names the period of the cap that was hit. A day cap resets at midnight UTC, a month cap on the 1st.
import { describe, expect, it } from "vitest";
import { INBOX_ACTION_LABEL, inboxActionLabel } from "@/lib/dashboard/inbox";
import { inboxActionLabel as fromStudio } from "@/lib/studio/inbox";

describe("inbox action labels (H21)", () => {
  it("a day cap says wait until tomorrow (UTC)", () => {
    expect(inboxActionLabel("day_cap", "wait")).toBe("Wait until tomorrow (UTC)");
  });
  it("a month cap keeps wait until next month", () => {
    expect(inboxActionLabel("monthly_cap", "wait")).toBe("Wait until next month");
  });
  it("the flat label for wait names no period, so it is never wrong for a day cap", () => {
    expect(INBOX_ACTION_LABEL.wait).toBe("Wait");
    expect(inboxActionLabel("quote", "wait")).toBe("Wait");
  });
  it("other actions keep their label on every gate", () => {
    expect(inboxActionLabel("day_cap", "raise_limit")).toBe("Raise the limit");
    expect(inboxActionLabel("monthly_cap", "raise_limit")).toBe(INBOX_ACTION_LABEL.raise_limit);
    expect(inboxActionLabel("quote", "approve")).toBe("Approve");
  });
  it("the studio module re-exports the helper", () => {
    expect(fromStudio).toBe(inboxActionLabel);
  });
});
