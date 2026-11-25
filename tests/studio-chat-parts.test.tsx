import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/studio", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { MessageParts } from "@/components/studio/MessageParts";
import { ToolErrorCard } from "@/components/studio/ToolErrorCard";
import { SAMPLE_PLAYGROUND } from "@/lib/studio";
import { answerStateMessage, fromPlaygroundMessages, type StudioUIMessage } from "@/lib/studio/chat-parts";

afterEach(cleanup);

const item = SAMPLE_PLAYGROUND.panelItems[0]!;
const okPart = {
  type: "tool-visualise", toolCallId: "vis_1", state: "output-available", input: { widgetId: "share" }, output: { status: "ok", item },
} as const;
const assistant = (parts: unknown[]): StudioUIMessage => ({ id: "ask_1", role: "assistant", parts: parts as StudioUIMessage["parts"] });

const show = (message: StudioUIMessage, extra: Partial<Parameters<typeof MessageParts>[0]> = {}) =>
  render(
    <MessageParts message={message} onToggleCard={vi.fn()} onApproval={vi.fn()} onAsk={vi.fn()} {...extra} />,
  );

describe("MessageParts (founder chat step 4)", () => {
  it("a drawable visualise part shows the fixed reply line and its result card", () => {
    const onToggleCard = vi.fn();
    show(assistant([okPart]), { question: "Chart my share of voice", onToggleCard });
    expect(screen.getByText("[SAMPLE] Here is share of voice, 30 days.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Share of voice, 30 days/ }));
    expect(onToggleCard).toHaveBeenCalledWith(`${item.id}_ask_1`, expect.any(HTMLButtonElement));
  });

  it("an output-error part shows the tool error card and never its errorText", () => {
    const { container } = show(
      assistant([{ type: "tool-visualise", toolCallId: "vis_1", state: "output-error", input: {}, errorText: "SECRET stack trace" }]),
    );
    expect(screen.getByRole("alert").textContent).toContain("did not finish");
    expect(container.innerHTML).not.toContain("SECRET");
  });

  it("renders user text as text, never as markup", () => {
    const { container } = show({ id: "u1", role: "user", parts: [{ type: "text", text: "<img src=x onerror=alert(1)>" }] });
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  });

  it("a visualise part with an extra field in its output is the bad_data state, never drawn", () => {
    show(assistant([{ ...okPart, output: { ...okPart.output, extra: "x" } }]));
    expect(screen.getByRole("alert").textContent).toContain("Could not load this right now. Nothing was changed.");
    expect(screen.queryByText(/Here is/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Share of voice/ })).toBeNull();
  });

  it("a second visualise part is the bad_data state, shown once", () => {
    show(assistant([okPart, { ...okPart, toolCallId: "vis_2" }]));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText(/Here is/)).toBeNull();
  });

  it("offers Try again on the bad_data state only when a retry is given", () => {
    const onRetry = vi.fn();
    show(assistant([okPart, okPart]), { onRetry });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("an assistant text part renders nothing (no agent prose, #158 D8.6)", () => {
    const { container } = show(assistant([{ type: "text", text: "Model prose that was never checked." }]));
    expect(container.textContent).toBe("");
  });

  it("an unknown part type renders nothing and does not throw", () => {
    const { container } = show(assistant([{ type: "data-something-new", data: { text: "hidden" } }, { type: "step-start" }]));
    expect(container.textContent).toBe("");
  });

  it("a running tool part renders nothing of its input", () => {
    const { container } = show(assistant([{ type: "tool-visualise", toolCallId: "vis_1", state: "input-available", input: { widgetId: "share" } }]));
    expect(container.textContent).toBe("");
  });

  it("a data-answer-state part shows that state with its suggestions, dropping ids that are not widgets", () => {
    show(answerStateMessage("a1", "cant_answer", ["share", "not-a-widget" as never]), { onAsk: vi.fn() });
    expect(screen.getByText("I can't answer that yet. These are the closest:")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Closest questions" }).querySelectorAll("a, button")).toHaveLength(1);
  });

  it("a non-ok output shows its state with the closest questions to the turn it answers", () => {
    show(assistant([{ ...okPart, input: {}, output: { status: "error", code: "unknown_widget" } }]), { question: "What changed this week" });
    expect(screen.getByText("I can't answer that yet. These are the closest:")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Closest questions" }).querySelectorAll("a, button")).toHaveLength(3);
  });

  it("a seeded sample message keeps its fixed text and result cards", () => {
    const seeded = fromPlaygroundMessages(SAMPLE_PLAYGROUND.messages);
    const agent = SAMPLE_PLAYGROUND.messages.find((m) => m.role === "agent")!;
    show(seeded.find((m) => m.id === agent.id)!);
    expect(screen.getByText(agent.text)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(agent.resultCards.length);
  });
});

describe("ToolErrorCard", () => {
  it("uses fixed copy per tool, a generic label for an unknown tool, and Try again only when given", () => {
    const onRetry = vi.fn();
    render(<ToolErrorCard toolName="visualise" onRetry={onRetry} />);
    expect(screen.getByRole("alert").textContent).toContain("Building the chart did not finish. The answer below leaves it out.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    cleanup();
    render(<ToolErrorCard toolName="some_new_tool<script>" />);
    expect(screen.getByRole("alert").textContent).toContain("A step did not finish.");
    expect(screen.getByRole("alert").textContent).not.toContain("some_new_tool");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
