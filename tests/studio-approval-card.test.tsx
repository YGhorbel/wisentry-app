import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/studio/p/x",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// The real useChat, with a spy on what the card hands to addToolApprovalResponse. No route, no network, no model.
const approvals = vi.hoisted(() => vi.fn());
vi.mock("@ai-sdk/react", async (importActual) => {
  const real = await importActual<typeof import("@ai-sdk/react")>();
  return {
    ...real,
    useChat: (...args: Parameters<typeof real.useChat>) => {
      const chat = real.useChat(...args);
      return {
        ...chat,
        addToolApprovalResponse: (response: Parameters<typeof chat.addToolApprovalResponse>[0]) => {
          approvals(response);
          return chat.addToolApprovalResponse(response);
        },
      };
    },
  };
});

import { ApprovalCard } from "@/components/studio/ApprovalCard";
import { PlaygroundView } from "@/components/studio/PlaygroundView";
import { SAMPLE_PLAYGROUND } from "@/lib/studio";
import { NEW_PLAYGROUND } from "@/lib/studio/sample";
import { chunksFetch, visualiseFetch } from "./studio-ask-fake";

beforeAll(() => {
  class Observer { observe() {} unobserve() {} disconnect() {} }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  approvals.mockReset();
});

const ask = (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

/** A `request_capability` call that waits for the founder. Its input and its reason are never shown. */
const approvalFetch = () =>
  chunksFetch([
    { type: "tool-input-available", toolCallId: "cap_1", toolName: "request_capability", input: { topic: "SECRET-INPUT" } },
    { type: "tool-approval-request", approvalId: "apr_1", toolCallId: "cap_1" },
  ]);

describe("approval card in the chat (founder chat step 4)", () => {
  it("Send to the team hands over exactly { id, approved: true }, with no reason", async () => {
    vi.stubGlobal("fetch", approvalFetch());
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    const card = await screen.findByRole("group", { name: "Ask the team to add this?" });
    expect(document.body.textContent).not.toContain("SECRET-INPUT");
    expect(document.body.textContent).not.toContain("request_capability");
    fireEvent.click(within(card).getByRole("button", { name: "Send to the team" }));
    expect(approvals).toHaveBeenCalledTimes(1);
    expect(approvals.mock.calls[0]![0]).toStrictEqual({ id: "apr_1", approved: true });
    expect(await screen.findByText("Allowed. Working on it.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Ask the team to add this?" })).toBeNull();
  });

  it("Not now hands over approved: false and says nothing was sent", async () => {
    vi.stubGlobal("fetch", approvalFetch());
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    const card = await screen.findByRole("group", { name: "Ask the team to add this?" });
    fireEvent.click(within(card).getByRole("button", { name: "Not now" }));
    expect(approvals.mock.calls[0]![0]).toStrictEqual({ id: "apr_1", approved: false });
    expect(await screen.findByText("Skipped. Nothing was sent.")).toBeTruthy();
  });

  it("shows no card when no part asks for approval", async () => {
    const item = SAMPLE_PLAYGROUND.panelItems[0]!;
    vi.stubGlobal("fetch", visualiseFetch({ widgetId: "share" }, { status: "ok", item }));
    render(<PlaygroundView playground={NEW_PLAYGROUND} />);
    ask("Chart my share of voice");
    expect(await screen.findByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send to the team" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(approvals).not.toHaveBeenCalled();
  });
});

describe("ApprovalCard", () => {
  it("uses fixed copy for request_capability and calls one handler per button", () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    render(<ApprovalCard toolName="request_capability" onApprove={onApprove} onDeny={onDeny} />);
    fireEvent.click(screen.getByRole("button", { name: "Send to the team" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  it("an unknown tool gets the generic question and never its name", () => {
    render(<ApprovalCard toolName="drop_tables" onApprove={vi.fn()} onDeny={vi.fn()} />);
    expect(screen.getByRole("group", { name: "Allow this step?" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
    expect(document.body.textContent).not.toContain("drop_tables");
  });

  it("disabled holds both buttons", () => {
    render(<ApprovalCard toolName="request_capability" onApprove={vi.fn()} onDeny={vi.fn()} disabled />);
    for (const name of ["Send to the team", "Not now"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  });
});
