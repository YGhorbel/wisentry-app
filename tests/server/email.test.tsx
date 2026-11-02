// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { SESv2Client } from "@aws-sdk/client-sesv2";
import { renderWelcome, sendWelcome } from "@/server/waitlist/email";
import type { SignupRow } from "@/server/waitlist/submission";

const ses = { region: "us-east-1", from: "Wisentry <hello@wisentry.us>", replyTo: "yassineghorbel877@gmail.com" };
const row: SignupRow = {
  email: "founder@example.com", mode: "business", url: "https://shop.example.com", idea: null,
  audience: null, country: "France", model: null, stage: "Building it",
};

describe("renderWelcome", () => {
  it("has the subject, logo and no banned text in both modes", async () => {
    for (const mode of ["business", "idea"] as const) {
      const m = await renderWelcome(mode);
      expect(m.subject).toBe("You're on the Wisentry waitlist");
      expect(m.html).toContain("https://wisentry.us/brand/wisentry-logo-azure.png");
      // React leaves <!--$--> Suspense markers in the HTML; only visible text matters.
      const visibleHtml = m.html.replace(/<!--[\s\S]*?-->/g, "");
      for (const s of [visibleHtml, m.text]) {
        expect(s).not.toContain("$");
        expect(s).not.toMatch(/revnu/i);
        expect(s).toMatch(/wisentry/i);
      }
    }
  });

  it("gives each mode its own next-step line", async () => {
    const biz = await renderWelcome("business");
    const idea = await renderWelcome("idea");
    expect(biz.text).toMatch(/business/i);
    expect(idea.text).toMatch(/idea/i);
    expect(biz.text).not.toBe(idea.text);
  });
});

describe("sendWelcome", () => {
  it("sends from the domain address with Reply-To and both bodies", async () => {
    const send = vi.fn<(...a: unknown[]) => Promise<object>>(async () => ({}));
    await sendWelcome(row, ses, { send } as unknown as SESv2Client);
    const input = (send.mock.calls[0][0] as { input: Record<string, unknown> }).input as {
      FromEmailAddress: string; ReplyToAddresses: string[]; Destination: { ToAddresses: string[] };
      Content: { Simple: { Subject: { Data: string }; Body: { Html: { Data: string }; Text: { Data: string } } } };
    };
    expect(input.FromEmailAddress).toBe("Wisentry <hello@wisentry.us>");
    expect(input.ReplyToAddresses).toEqual(["yassineghorbel877@gmail.com"]);
    expect(input.Destination.ToAddresses).toEqual(["founder@example.com"]);
    expect(input.Content.Simple.Body.Html.Data).toContain("<html");
    expect(input.Content.Simple.Body.Text.Data.length).toBeGreaterThan(20);
  });
});
