import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GapBlock } from "@/components/studio/GapBlock";
import type { InboxItem } from "@/lib/dashboard/inbox";
import { GAP_TOPIC_LABELS, type AnswerGap } from "@/lib/studio/chat-answer";

afterEach(cleanup);

const gaps: AnswerGap[] = [
  { kind: "not_known_yet", topicId: "revenue" },
  { kind: "not_known_yet", topicId: "objection", claimId: `clm_${"0".repeat(20)}` },
  { kind: "not_known_yet", topicId: "revenue" },
];

describe("GapBlock (founder chat step 5)", () => {
  it("names each gap topic once, from the fixed labels, under a 'What we don't know yet' heading", () => {
    render(<GapBlock gaps={gaps} />);
    const section = screen.getByRole("region", { name: "What we don't know yet" });
    expect(within(section).getByRole("heading", { level: 2 }).textContent).toBe("What we don't know yet");
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText(GAP_TOPIC_LABELS.revenue)).toBeTruthy();
    expect(within(items[1]!).getByText(GAP_TOPIC_LABELS.objection)).toBeTruthy();
    expect(within(items[0]!).getByText("Not connected")).toBeTruthy();
    expect(within(items[1]!).getByText("Not enough evidence")).toBeTruthy();
    expect(section.textContent).not.toContain("clm_");
  });

  it("without a handler the Ask the team button is disabled, with a note", () => {
    render(<GapBlock gaps={gaps.slice(0, 1)} />);
    const button = screen.getByRole("button", { name: /Ask the team/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("Asking the team is not open yet.")).toBeTruthy();
  });

  it("with a handler the button calls it with the topic id", () => {
    const onAskTeam = vi.fn();
    render(<GapBlock gaps={gaps} onAskTeam={onAskTeam} />);
    const buttons = screen.getAllByRole("button", { name: /Ask the team/ }) as HTMLButtonElement[];
    expect(buttons.every((b) => !b.disabled)).toBe(true);
    fireEvent.click(buttons[1]!);
    expect(onAskTeam).toHaveBeenCalledWith("objection");
    expect(screen.queryByText("Asking the team is not open yet.")).toBeNull();
  });

  describe("request state from the inbox (Q3, #265)", () => {
    const request = (over: Partial<InboxItem> = {}): InboxItem => ({
      id: `inb_${"1".repeat(20)}`, gate: "capability_request", actions: ["dismiss"], status: "open", runKind: "chat_capability", runId: "chat_run_1",
      detail: { topic_id: "revenue", gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
      createdAt: "2026-11-20T10:00:00.000Z", expiresAt: "2026-11-27T10:00:00.000Z", ...over,
    });
    const row = (over: Partial<InboxItem> | null) => {
      render(<GapBlock gaps={gaps.slice(0, 1)} inbox={over ? [request(over)] : []} />);
      return screen.getByRole("listitem");
    };
    const askButton = (li: HTMLElement) => within(li).queryByRole("button", { name: /Ask the team/ });
    const inboxLink = (li: HTMLElement) => within(li).queryByRole("link", { name: "See it in your inbox" });

    it("no request: the Ask the team button", () => {
      const li = row(null);
      expect(askButton(li)).toBeTruthy();
      expect(inboxLink(li)).toBeNull();
    });

    it("open: Already asked and a link to the inbox, no button", () => {
      const li = row({});
      expect(within(li).getByText("Already asked")).toBeTruthy();
      expect(inboxLink(li)!.getAttribute("href")).toBe("/studio/inbox");
      expect(askButton(li)).toBeNull();
      expect(screen.queryByText("Asking the team is not open yet.")).toBeNull();
    });

    it("seen: the team has seen it, no button", () => {
      const li = row({ outcome: "seen" });
      expect(within(li).getByText("The team has seen this request")).toBeTruthy();
      expect(askButton(li)).toBeNull();
    });

    it("not planned: says so and gives the button back", () => {
      const li = row({ status: "cancelled", outcome: "not_planned" });
      expect(within(li).getByText("Not planned for now")).toBeTruthy();
      expect(askButton(li)).toBeTruthy();
    });

    it("added: asks the founder to ask again, no button", () => {
      const li = row({ status: "approved", outcome: "added" });
      expect(within(li).getByText("Added. Ask your question again.")).toBeTruthy();
      expect(askButton(li)).toBeNull();
    });

    it("withdrawn: the button comes back, and its hidden label is the topic label only", () => {
      const li = row({ status: "declined" });
      const button = askButton(li)!;
      expect(button.textContent).toBe(`Ask the team: ${GAP_TOPIC_LABELS.revenue}`);
      expect(li.textContent).not.toContain("inb_");
    });
  });

  it("renders nothing for no gaps", () => {
    const { container } = render(<GapBlock gaps={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
