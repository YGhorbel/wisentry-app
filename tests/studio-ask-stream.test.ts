import { createUIMessageStream, readUIMessageStream, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";

describe("tool-visualise stream with no model (H28 first test)", () => {
  it("writes one tool part and reads it back as output-available", async () => {
    const stream = createUIMessageStream({
      execute({ writer }) {
        writer.write({ type: "start" });
        writer.write({ type: "tool-input-available", toolCallId: "c1", toolName: "visualise", input: { widgetId: "share" } });
        writer.write({ type: "tool-output-available", toolCallId: "c1", output: { status: "empty", reason: "no_data" } });
        writer.write({ type: "finish" });
      },
    });
    let last: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream })) last = m;
    expect(last?.parts).toHaveLength(1);
    expect(last?.parts[0]).toMatchObject({ type: "tool-visualise", state: "output-available", output: { status: "empty" } });
  });
});
