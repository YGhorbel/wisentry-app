import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/studio", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { MessageParts } from "@/components/studio/MessageParts";
import type { StudioUIMessage } from "@/lib/studio/chat-parts";

afterEach(cleanup);

/** Q3 (#265): what the chat shows once request_capability returns. Fixtures hold ids and enums only. */
const ITEM_ID = `inb_${"a".repeat(20)}`;
const part = (state: string, extra: Record<string, unknown> = {}) => ({
  type: "tool-request_capability", toolCallId: "cap_1", state,
  input: { topicId: "revenue", gapType: "not_known_yet", widgetGroup: "none", closestWidgetId: "none", reason: "no_match" }, ...extra,
});
const show = (p: unknown) =>
  render(
    <MessageParts
      message={{ id: "ask_1", role: "assistant", parts: [p] as StudioUIMessage["parts"] }}
      onToggleCard={vi.fn()} onApproval={vi.fn()} onAsk={vi.fn()}
    />,
  );
const FAILED = "That request did not go through. Nothing was sent.";

describe("MessageParts: request_capability result (Q3, #265)", () => {
  it("created: the sent line and a link to the inbox, never the item id", () => {
    const { container } = show(part("output-available", { output: { status: "created", itemId: ITEM_ID } }));
    expect(screen.getByText("Sent. You can follow it in your inbox.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open your inbox" }).getAttribute("href")).toBe("/studio/inbox");
    expect(container.innerHTML).not.toContain(ITEM_ID);
    expect(container.textContent).not.toMatch(/team sees it/i);
  });

  it("already open: the already-asked line and a link to the inbox", () => {
    const { container } = show(part("output-available", { output: { status: "already_open", itemId: ITEM_ID } }));
    expect(screen.getByText("Already asked. Nothing new was sent.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See it in your inbox" }).getAttribute("href")).toBe("/studio/inbox");
    expect(container.innerHTML).not.toContain(ITEM_ID);
  });

  it.each([
    ["mismatch", part("output-available", { output: { status: "mismatch" } })],
    ["no_project", part("output-available", { output: { status: "no_project" } })],
    ["output-error", part("output-error", { errorText: "SECRET stack" })],
    ["malformed output", part("output-available", { output: { status: "created", itemId: ITEM_ID, note: "SECRET" } })],
    ["no output", part("output-available", { output: null })],
  ])("%s: the failure line, no link, nothing from the part", (_name, p) => {
    const { container } = show(p);
    expect(screen.getByText(FAILED)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.innerHTML).not.toContain("SECRET");
    expect(container.innerHTML).not.toContain("revenue");
  });

  it("the in-flight and declined lines stay as they were", () => {
    show(part("approval-responded", { approval: { id: "apr_1", approved: true } }));
    expect(screen.getByText("Allowed. Working on it.")).toBeTruthy();
    cleanup();
    show(part("output-denied", { approval: { id: "apr_1", approved: false } }));
    expect(screen.getByText("Skipped. Nothing was sent.")).toBeTruthy();
  });

  it("another tool's error still shows the tool error card", () => {
    show({ type: "tool-visualise", toolCallId: "vis_1", state: "output-error", input: {}, errorText: "x" });
    expect(screen.getByRole("alert").textContent).toContain("did not finish");
    expect(screen.queryByText(FAILED)).toBeNull();
  });
});
