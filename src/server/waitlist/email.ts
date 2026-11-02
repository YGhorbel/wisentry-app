import { createElement } from "react";
import { render } from "@react-email/render";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { WaitlistMode } from "@/components/landing/waitlist-validation";
import { WelcomeEmail } from "@/emails/WelcomeEmail";
import type { WaitlistConfig } from "@/server/config";
import type { SignupRow } from "./submission";

const SUBJECT = "You're on the Wisentry waitlist";

export async function renderWelcome(mode: WaitlistMode): Promise<{ subject: string; html: string; text: string }> {
  const el = createElement(WelcomeEmail, { mode });
  const [html, text] = await Promise.all([render(el), render(el, { plainText: true })]);
  return { subject: SUBJECT, html, text };
}

let shared: SESv2Client | undefined;

/** Sends the welcome email through SES. Throws on failure so the caller can log it and leave welcome_sent_at empty. */
export async function sendWelcome(row: SignupRow, ses: WaitlistConfig["ses"], client?: SESv2Client): Promise<void> {
  const ses2 = client ?? (shared ??= new SESv2Client({ region: ses.region }));
  const { subject, html, text } = await renderWelcome(row.mode);
  await ses2.send(
    new SendEmailCommand({
      FromEmailAddress: ses.from,
      ReplyToAddresses: [ses.replyTo],
      Destination: { ToAddresses: [row.email] },
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: "UTF-8" },
          Body: { Html: { Data: html, Charset: "UTF-8" }, Text: { Data: text, Charset: "UTF-8" } },
        },
      },
    }),
  );
}
