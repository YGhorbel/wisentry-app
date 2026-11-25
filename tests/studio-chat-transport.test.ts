import { describe, expect, it, vi } from "vitest";
import type { StudioUIMessage } from "@/lib/studio/chat-parts";
import { studioTransport, toAskBody } from "@/lib/studio/chat-transport";
import { AskBodySchema } from "@/lib/studio/types";

const user = (id: string, text: string, metadata?: StudioUIMessage["metadata"]): StudioUIMessage => ({
  id, role: "user", metadata, parts: text ? [{ type: "text", text }] : [],
});
const agent = (id: string): StudioUIMessage => ({ id, role: "assistant", parts: [{ type: "text", text: "earlier answer" }] });

describe("toAskBody (founder chat step 4)", () => {
  it("a text turn gives exactly { text }, and the route schema accepts it", () => {
    const body = toAskBody(user("u1", "Chart my share of voice"));
    expect(body).toEqual({ text: "Chart my share of voice" });
    expect(AskBodySchema.safeParse(body).success).toBe(true);
  });

  it("a chip turn sends the intent id from metadata, not its text", () => {
    const body = toAskBody(user("u1", "How visible are we?", { intentId: "visibility" }));
    expect(body).toEqual({ intentId: "visibility" });
    expect(AskBodySchema.safeParse(body).success).toBe(true);
  });

  it("passes a range of 30 through", () => {
    expect(toAskBody(user("u1", "Chart my share of voice"), 30)).toEqual({ text: "Chart my share of voice", range: 30 });
  });

  it("an empty turn, an assistant turn or no turn gives null", () => {
    expect(toAskBody(user("u1", "   "))).toBeNull();
    expect(toAskBody(user("u1", ""))).toBeNull();
    expect(toAskBody(agent("a1"))).toBeNull();
    expect(toAskBody(undefined)).toBeNull();
  });

  it("a turn the route would refuse (too long) gives null", () => {
    expect(toAskBody(user("u1", "x".repeat(501)))).toBeNull();
  });
});

describe("studioTransport", () => {
  it("POSTs only the last turn to the ask route, under the 4096 byte cap, with 20 earlier messages", async () => {
    const fetchSpy = vi.fn(async () => new Response("x", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);
    const history: StudioUIMessage[] = [];
    for (let i = 0; i < 10; i++) history.push(user(`u${i}`, `earlier question ${i} `.repeat(20)), agent(`a${i}`));
    history.push(user("last", "Chart my share of voice"));
    await expect(
      studioTransport().sendMessages({
        chatId: "c1", messages: history, abortSignal: undefined, trigger: "submit-message", messageId: undefined,
      }),
    ).rejects.toMatchObject({ statusCode: 500 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/studio/ask");
    expect(init.method).toBe("POST");
    const raw = String(init.body);
    expect(JSON.parse(raw)).toEqual({ text: "Chart my share of voice" });
    expect(new TextEncoder().encode(raw).length).toBeLessThan(4096);
    expect(raw).not.toContain("earlier");
    vi.unstubAllGlobals();
  });
});
