import type { ReactElement } from "react";
import type { WaitlistMode } from "@/components/landing/waitlist-validation";

// Email clients ignore stylesheets, so styles are inline. Colours from docs/design-brief.md.
const C = { azure: "#0A6CFF", heading: "#00297A", body: "#07122B", muted: "#4A5878", page: "#F8FBFF", border: "#D9E6FA" };
const LOGO = "https://wisentry.us/brand/wisentry-logo-azure.png";

const NEXT_STEP: Record<WaitlistMode, string> = {
  business: "When agents open, we will start with the business website you shared.",
  idea: "When agents open, we will start with the idea you described.",
};

const p = { margin: "0 0 16px", fontSize: "16px", lineHeight: "24px", color: C.body } as const;

/** Welcome email sent once per address after a waitlist signup is saved. */
export function WelcomeEmail({ mode }: { mode: WaitlistMode }): ReactElement {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>You&apos;re on the Wisentry waitlist</title>
      </head>
      <body style={{ margin: 0, padding: "24px 12px", background: C.page, fontFamily: "Inter, Arial, sans-serif" }}>
        <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ maxWidth: "560px", margin: "0 auto" }}>
          <tbody>
            <tr>
              <td style={{ background: "#FFFFFF", border: `1px solid ${C.border}`, borderRadius: "12px", padding: "32px" }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- email HTML, next/image does not apply */}
                <img src={LOGO} alt="Wisentry" width={140} style={{ display: "block", marginBottom: "24px", border: 0 }} />
                <h1 style={{ margin: "0 0 16px", fontSize: "22px", lineHeight: "30px", color: C.heading }}>
                  You&apos;re on the Wisentry waitlist
                </h1>
                <p style={p}>Thanks for joining. Your spot on the waitlist is saved.</p>
                <p style={p}>{NEXT_STEP[mode]} We will email you as soon as it is ready for you.</p>
                <p style={{ ...p, margin: 0 }}>
                  Questions or something to add? Just reply to this email and it reaches the team.
                </p>
              </td>
            </tr>
            <tr>
              <td style={{ padding: "16px 8px", fontSize: "12px", lineHeight: "18px", color: C.muted, textAlign: "center" }}>
                You got this email because this address joined the waitlist at{" "}
                <a href="https://wisentry.us" style={{ color: C.azure }}>wisentry.us</a>.
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
}
