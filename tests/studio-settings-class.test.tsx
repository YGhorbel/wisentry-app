import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClassSettings, requestClassChange } from "@/components/studio/ClassSettings";
import { ClassViewProvider } from "@/components/studio/class-view";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import type { ClassView } from "@/lib/studio/classes";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** C5: the Settings class control reads the loaded class view and only requests a change (an Inbox item); fakes only. */
const b2b: ClassView = {
  class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", briefRerun: false,
  widgets: WIDGET_IDS.filter((id) => id !== "persona-cards" && id !== "citation-reddit"), chips: ["visibility", "share", "sentiment"],
};
const section = () => screen.getByRole("region", { name: "Business class" });
const reply = (status: number, body: unknown) => vi.fn(async () => Response.json(body, { status }));

function renderWith(view: ClassView | null, fetchSpy = vi.fn()) {
  vi.stubGlobal("fetch", fetchSpy);
  render(<ClassViewProvider initial={view}><ClassSettings /></ClassViewProvider>);
  return fetchSpy;
}

describe("settings business class", () => {
  it("with no class view it shows the dev note, no control and fetches nothing", () => {
    const spy = renderWith(null);
    expect(within(section()).getByText(/available in development only/)).toBeTruthy();
    expect(within(section()).queryByRole("button", { name: "Request change" })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows the current class and audience, and offers only the other classes", () => {
    const spy = renderWith(b2b);
    expect(within(section()).getByText("Businesses (B2B)")).toBeTruthy();
    expect(within(section()).getByText(/your buyers/)).toBeTruthy();
    const radios = within(section()).getAllByRole("radio").map((r) => (r as HTMLInputElement).value);
    expect(radios).toEqual(["b2c", "b2b2c"]);
    expect((within(section()).getByRole("button", { name: "Request change" }) as HTMLButtonElement).disabled).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows the re-run note when the Brief needs it", () => {
    renderWith({ ...b2b, briefRerun: true });
    expect(within(section()).getByText(/Run the Brief again/)).toBeTruthy();
  });

  it("a request posts the class to the gateway and points to the Inbox", async () => {
    const spy = renderWith(b2b, reply(202, { itemId: "inb_abcdefghij0123456789" }));
    fireEvent.click(screen.getByRole("radio", { name: /Consumers \(B2C\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Request change" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/Waiting for your approval in Inbox/);
    expect(within(status).getByRole("link", { name: "Inbox" }).getAttribute("href")).toBe("/studio/inbox");
    expect(spy).toHaveBeenCalledWith("/api/projects/class", expect.objectContaining({
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ class: "b2c" }),
    }));
  });

  it("with no class set yet it says the Guide sets it and offers no change", () => {
    renderWith({ ...b2b, class: null, packRef: null, audienceNoun: "customers" });
    expect(within(section()).getByText("Not set yet")).toBeTruthy();
    expect(within(section()).queryAllByRole("radio")).toHaveLength(0);
  });

  it("shows a refusal as an alert", async () => {
    renderWith(b2b, reply(409, { error: "daily_limit" }));
    fireEvent.click(screen.getByRole("radio", { name: /B2B2C/ }));
    fireEvent.click(screen.getByRole("button", { name: "Request change" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/once a day/);
  });
});

describe("requestClassChange", () => {
  const as = (f: ReturnType<typeof vi.fn>) => f as unknown as typeof fetch;
  it("maps each reply to one outcome", async () => {
    expect(await requestClassChange("b2c", as(reply(202, { itemId: "inb_abcdefghij0123456789" })))).toEqual({ kind: "sent" });
    expect(await requestClassChange("b2c", as(reply(202, { itemId: "bad" })))).toEqual({ kind: "error" });
    expect(await requestClassChange("b2c", as(reply(403, { error: "consent_required", version: "v1" })))).toEqual({ kind: "consent" });
    for (const code of ["onboarding", "no_class", "same_class", "daily_limit"] as const) {
      expect(await requestClassChange("b2c", as(reply(409, { error: code })))).toEqual({ kind: "refused", code });
    }
    expect(await requestClassChange("b2c", as(reply(409, { error: "other" })))).toEqual({ kind: "error" });
    expect(await requestClassChange("b2c", as(reply(429, { error: "rate_limited" })))).toEqual({ kind: "rate_limited" });
    expect(await requestClassChange("b2c", as(reply(502, { error: "x" })))).toEqual({ kind: "error" });
    expect(await requestClassChange("b2c", as(vi.fn(async () => { throw new Error("down"); })))).toEqual({ kind: "error" });
  });
});
