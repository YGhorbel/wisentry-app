import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrawlCapSetting } from "@/components/dashboard/crawl-cap-setting";
import { CRAWL_PAGE_CAP_MAX } from "@/lib/dashboard/crawl-cap";

afterEach(cleanup);
const input = () => screen.getByLabelText("Crawl page cap") as HTMLInputElement;

describe("crawl page cap setting", () => {
  it("shows a plain label, the unit and the limits", () => {
    render(<CrawlCapSetting value={null} />);
    expect(input().type).toBe("number");
    expect(input().min).toBe("1");
    expect(input().max).toBe(String(CRAWL_PAGE_CAP_MAX));
    expect(input().value).toBe("");
    expect(screen.getByText("pages")).toBeTruthy();
  });
  it("shows the saved value", () => {
    render(<CrawlCapSetting value={30} />);
    expect(input().value).toBe("30");
  });
  it("has no save button on sample data", () => {
    render(<CrawlCapSetting value={null} />);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
  it("saves a whole number", async () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    render(<CrawlCapSetting value={null} save={save} />);
    fireEvent.change(input(), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved.")).toBeTruthy());
    expect(save).toHaveBeenCalledWith({ crawlPageCap: 20 });
  });
  it("saves an empty field as no setting", async () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    render(<CrawlCapSetting value={30} save={save} />);
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ crawlPageCap: null }));
  });
  it("refuses a value outside 1 to the limit, or not whole, without calling the server", () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    render(<CrawlCapSetting value={null} save={save} />);
    for (const bad of ["0", String(CRAWL_PAGE_CAP_MAX + 1), "2.5", "-4"]) {
      fireEvent.change(input(), { target: { value: bad } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("alert").textContent).toContain(`1 to ${CRAWL_PAGE_CAP_MAX}`);
    }
    expect(save).not.toHaveBeenCalled();
  });
  it("refuses letters (the number field then reads empty) instead of clearing the setting", async () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    render(<CrawlCapSetting value={30} save={save} />);
    // jsdom drops non-numeric text from a number input without flagging it, so set the browser's badInput state by hand.
    Object.defineProperty(input(), "validity", { configurable: true, value: { ...input().validity, badInput: true } });
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toContain(`1 to ${CRAWL_PAGE_CAP_MAX}`);
    expect(save).not.toHaveBeenCalled();
  });
  it("says so when the save fails", async () => {
    render(<CrawlCapSetting value={null} save={async () => ({ ok: false as const })} />);
    fireEvent.change(input(), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not save"));
  });
});
