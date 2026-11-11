import { describe, expect, it } from "vitest";
import type { LinkupClient } from "../src/linkup/client";
import { fetchMarkdown } from "../src/linkup/fetch-page";
import { SourceError } from "../src/listener/sources/types";

const clientOf = (markdown: string): LinkupClient => ({ fetch: async () => ({ markdown }) }) as unknown as LinkupClient;
const pay = () => true;
const GONE = ["[deleted]", "[removed]", "This thread has been removed by the moderators.", "This post was deleted.", "Page not found", "Sorry, this page isn’t available.", "Thé thread was rémoved"];

describe("fetchMarkdown gone pages", () => {
  for (const text of GONE) {
    it(`rejects a gone page: ${text.slice(0, 30)}`, async () => {
      await expect(fetchMarkdown(clientOf(text), "https://example.com/a", pay)).rejects.toMatchObject({ name: "SourceError", kind: "not_found" });
    });
  }
  it("keeps a long page that only mentions a removal", async () => {
    const md = "I asked why my comment was [removed] and people explained the rules. ".repeat(60);
    await expect(fetchMarkdown(clientOf(md), "https://example.com/a", pay)).resolves.toContain("explained");
  });
  it("keeps a locked thread that still has content", async () => {
    const md = "This thread is locked. " + "Real discussion about budgeting apps and what people pay for them. ".repeat(30);
    await expect(fetchMarkdown(clientOf(md), "https://example.com/a", pay)).resolves.toContain("Real discussion");
  });
  it("is a SourceError", async () => {
    const e = await fetchMarkdown(clientOf("[deleted]"), "https://example.com/a", pay).catch((x) => x);
    expect(e).toBeInstanceOf(SourceError);
  });
});
