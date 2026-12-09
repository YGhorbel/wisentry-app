import { expect, test } from "@playwright/test";
import { pickSignInMessage, signInLinkFrom, type MailSummary } from "../lib/mailpit";

const BASE = "http://localhost:3000";
const TOKEN = "A".repeat(43);
const LINK = `${BASE}/signin/verify#token=${TOKEN}&next=%2Fonboarding`;
const text = `Sign in to Wisentry with this link:\n\n${LINK}\n\nIt works once, for 15 minutes. If you did not ask for it, ignore this email.\n`;

const msg = (over: Partial<MailSummary>): MailSummary => ({
  ID: "m1", Created: "2026-11-19T10:00:05.000Z", Subject: "Your Wisentry sign-in link", To: [{ Address: "founder-r@example.test", Name: "" }], ...over,
});

test.describe("pickSignInMessage", () => {
  const since = new Date("2026-11-19T10:00:00.000Z");

  test("picks the newest sign-in message to the address, sent after the request", () => {
    const list = [msg({ ID: "old", Created: "2026-11-19T09:59:00.000Z" }), msg({ ID: "a" }), msg({ ID: "b", Created: "2026-11-19T10:00:09.000Z" })];
    expect(pickSignInMessage(list, "founder-r@example.test", since)?.ID).toBe("b");
  });

  test("ignores other recipients, other subjects and older mail", () => {
    const list = [
      msg({ ID: "x", To: [{ Address: "someone-else@example.test", Name: "" }] }),
      msg({ ID: "y", Subject: "Weekly digest" }),
      msg({ ID: "z", Created: "2026-11-19T09:00:00.000Z" }),
    ];
    expect(pickSignInMessage(list, "founder-r@example.test", since)).toBeNull();
  });

  test("matches the address without regard to case", () => {
    expect(pickSignInMessage([msg({ To: [{ Address: "Founder-R@Example.Test", Name: "" }] })], "founder-r@example.test", since)?.ID).toBe("m1");
  });
});

test.describe("signInLinkFrom", () => {
  test("returns the verify link from the email text", () => {
    expect(signInLinkFrom(text, BASE)).toBe(LINK);
  });

  test("returns null when the link points at another origin", () => {
    expect(signInLinkFrom(text.replace(BASE, "https://wisentry.us"), BASE)).toBeNull();
  });

  test("returns null when there is no verify link", () => {
    expect(signInLinkFrom("Hello, no link here.", BASE)).toBeNull();
  });
});
