import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/studio", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { ChatThread } from "@/components/studio/ChatThread";
import { MessageParts } from "@/components/studio/MessageParts";
import { ABSTAIN_COPY, CLAIM_TEXT_FLAG, GAP_TOPIC_LABELS, PROGRESS_COPY } from "@/lib/studio/chat-answer";
import type { StudioUIMessage } from "@/lib/studio/chat-parts";
import { clm, ev, goodPart } from "./studio-answer-fake";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const assistant = (parts: unknown[], id = "ask_1"): StudioUIMessage => ({ id, role: "assistant", parts: parts as StudioUIMessage["parts"] });
const show = (message: StudioUIMessage, extra: Partial<Parameters<typeof MessageParts>[0]> = {}) =>
  render(<MessageParts message={message} onToggleCard={vi.fn()} onApproval={vi.fn()} onAsk={vi.fn()} {...extra} />);

const answered = () => {
  const p = goodPart();
  p.data.gaps = [];
  p.data.coverage = { drafted: 1, kept: 1, dropped: 0, ratio: 1 };
  return p;
};

describe("data-answer in MessageParts (founder chat step 5)", () => {
  it("answered: each claim lists its evidence ids, with a link chip for each resolved quote", () => {
    const { container } = show(assistant([answered()]));
    const list = screen.getByRole("list", { name: "Answer, claim by claim" });
    const items = within(list).getAllByRole("listitem", { name: /claim/i });
    expect(items).toHaveLength(1);
    expect(list.textContent).toContain(ev(1));
    expect(list.textContent).toContain("Observed");
    const link = within(list).getByRole("link", { name: /I switched from spreadsheets/ });
    expect(link.getAttribute("href")).toBe("https://www.reddit.com/r/x/1");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByRole("region", { name: "What we don't know yet" })).toBeNull();
    expect(container.innerHTML).not.toContain(clm(1));
  });

  it("more than one quote sits behind a '+N more sources' disclosure", () => {
    show(assistant([answered()]));
    const more = screen.getByRole("button", { name: "+1 more source" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(ev(2))).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(ev(2))).toBeTruthy();
    expect(screen.getByText(/The free tier is enough/)).toBeTruthy();
  });

  it("hides the model-written claim text while the D8.6 flag is off", () => {
    vi.stubEnv(CLAIM_TEXT_FLAG, "");
    const { container } = show(assistant([answered()]));
    expect(container.textContent).not.toContain("MODEL-TEXT");
    expect(screen.getByText("Demand, checked against its sources.")).toBeTruthy();
  });

  it("shows the verified claim text as plain text only when the flag is on", () => {
    vi.stubEnv(CLAIM_TEXT_FLAG, "1");
    const p = answered();
    p.data.claims[0]!.text = "<b>MODEL-TEXT</b> **bold**";
    const { container } = show(assistant([p]));
    expect(screen.getByText("<b>MODEL-TEXT</b> **bold**")).toBeTruthy();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
  });

  it("partial: the claims, then the gaps by fixed topic copy, and the dropped count", () => {
    show(assistant([goodPart()]));
    expect(screen.getByText("I can answer part of this.")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Answer, claim by claim" })).toBeTruthy();
    const gaps = screen.getByRole("region", { name: "What we don't know yet" });
    expect(within(gaps).getByText(GAP_TOPIC_LABELS.revenue)).toBeTruthy();
    expect(screen.getByText("1 part moved to What we don't know yet")).toBeTruthy();
    expect((within(gaps).getByRole("button", { name: /Ask the team/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("abstained: the fixed reason and the gap topics, no claims", () => {
    const p = goodPart();
    p.data.claims = [];
    p.data.abstained = "too_few_rows";
    p.data.gaps = [{ kind: "not_known_yet", topicId: "segment" }, { kind: "not_known_yet", topicId: "why" }];
    show(assistant([p]));
    expect(screen.getByText("I can't answer this from your evidence yet.")).toBeTruthy();
    expect(screen.getByText(ABSTAIN_COPY.too_few_rows)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Answer, claim by claim" })).toBeNull();
    const gaps = screen.getByRole("region", { name: "What we don't know yet" });
    expect(within(gaps).getByText(GAP_TOPIC_LABELS.segment)).toBeTruthy();
    expect(within(gaps).getByText(GAP_TOPIC_LABELS.why)).toBeTruthy();
  });

  it("a data-answer part that fails the schema is the tool error card, and none of its text shows", () => {
    const p = goodPart();
    Object.assign(p.data.claims[0]!, { caveats: ["SECRET caveat"] });
    const { container } = show(assistant([p]));
    expect(screen.getByRole("alert").textContent).toContain("Checking the answer did not finish.");
    expect(container.textContent).not.toMatch(/SECRET|MODEL-TEXT|spreadsheets/);
  });

  it("shows the latest progress step while streaming only, never with the answer", () => {
    const progress = (step: string) => ({ type: "data-answer-progress", id: "progress", data: { step } });
    show(assistant([progress("search"), progress("verify")]), { streaming: true });
    expect(screen.getByRole("status").textContent).toBe(PROGRESS_COPY.verify);
    expect(screen.queryByText(PROGRESS_COPY.search)).toBeNull();
    cleanup();
    const { container } = show(assistant([progress("verify")]));
    expect(container.innerHTML).toBe("");
    cleanup();
    show(assistant([progress("verify"), answered()]), { streaming: true });
    expect(screen.queryByText(PROGRESS_COPY.verify)).toBeNull();
    cleanup();
    const bad = show(assistant([progress("thinking hard")]), { streaming: true });
    expect(bad.container.textContent).not.toContain("thinking");
  });

  it("the thread shows the progress line in place of the chart loading line", () => {
    const user: StudioUIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Who complains about price?" }] };
    const streaming = assistant([{ type: "data-answer-progress", id: "progress", data: { step: "draft" } }]);
    render(<ChatThread messages={[user, streaming]} openPanelItemId={null} onToggleCard={vi.fn()} onApproval={vi.fn()} onAsk={vi.fn()} busy />);
    expect(screen.getByText(PROGRESS_COPY.draft)).toBeTruthy();
    expect(screen.queryByText("Building your chart...")).toBeNull();
  });
});
