// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { notifySlack, slackMessage } from "@/server/waitlist/slack";
import type { SignupRow } from "@/server/waitlist/submission";

const ideaRow: SignupRow = {
  email: "maker@example.com", mode: "idea", url: null, idea: "Meal planner on a budget",
  audience: "Busy parents", country: "Tunisia", model: "Subscription", stage: null,
};
const bizRow: SignupRow = {
  email: "founder@example.com", mode: "business", url: "https://shop.example.com", idea: null,
  audience: null, country: "France", model: null, stage: "Building it",
};

describe("slackMessage", () => {
  it("escapes mrkdwn control characters in user text", () => {
    const msg = JSON.stringify(slackMessage({ ...ideaRow, idea: "hi <!channel> <https://evil.example|click> & co" }, { inserted: true }));
    expect(msg).not.toContain("<!channel>");
    expect(msg).not.toContain("<https://evil.example|click>");
    expect(msg).toContain("&lt;!channel&gt;");
    expect(msg).toContain("&amp; co");
  });

  it("labels new vs updated signups", () => {
    expect(slackMessage(bizRow, { inserted: true }).text).toContain("New signup");
    expect(slackMessage(bizRow, { inserted: false }).text).toContain("Updated signup");
  });

  it("shows the key fields for each mode", () => {
    const biz = JSON.stringify(slackMessage(bizRow, { inserted: true }));
    expect(biz).toContain("founder@example.com");
    expect(biz).toContain("https://shop.example.com");
    expect(biz).toContain("Building it");
    const idea = JSON.stringify(slackMessage(ideaRow, { inserted: true }));
    expect(idea).toContain("Busy parents");
    expect(idea).toContain("Subscription");
  });

  it("keeps every field inside Slack's 2000-character field limit", () => {
    const msg = slackMessage({ ...ideaRow, audience: "b".repeat(5000), email: `${"c".repeat(5000)}@x.co` }, { inserted: true });
    const texts = JSON.stringify(msg).match(/"text":"(?:[^"\\]|\\.)*"/g) ?? [];
    for (const t of texts) expect(t.length).toBeLessThan(2000);
  });

  it("truncates the idea to 500 characters with an ellipsis", () => {
    const msg = JSON.stringify(slackMessage({ ...ideaRow, idea: "a".repeat(800) }, { inserted: true }));
    expect(msg).toContain(`${"a".repeat(500)}…`);
    expect(msg).not.toContain("a".repeat(501));
  });
});

describe("notifySlack", () => {
  it("posts JSON to the webhook", async () => {
    const f = vi.fn<(...a: unknown[]) => Promise<Response>>(async () => new Response("ok"));
    await notifySlack("https://hooks.slack.com/services/x", bizRow, { inserted: true }, f as typeof fetch);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://hooks.slack.com/services/x");
    expect(JSON.parse(init.body as string).text).toContain("New signup");
  });

  it("throws when Slack returns non-2xx", async () => {
    const f = vi.fn(async () => new Response("no", { status: 404 }));
    await expect(notifySlack("https://hooks.slack.com/x", bizRow, { inserted: true }, f as typeof fetch)).rejects.toThrow(/404/);
  });
});
