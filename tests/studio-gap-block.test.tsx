import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GapBlock } from "@/components/studio/GapBlock";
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

  it("renders nothing for no gaps", () => {
    const { container } = render(<GapBlock gaps={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
