/** Server-side settings for the waitlist backend, read from environment variables. */
export type WaitlistConfig = {
  db: { resourceArn: string; secretArn: string; database: string };
  ses: { region: string; from: string; replyTo: string };
  slackWebhookUrl: string;
  turnstileSecret: string;
  ipHashSalt: string;
};

const REQUIRED = [
  "DB_CLUSTER_ARN",
  "DB_SECRET_ARN",
  "DB_NAME",
  "AWS_REGION",
  "SES_FROM",
  "SES_REPLY_TO",
  "SLACK_WEBHOOK_URL",
  "TURNSTILE_SECRET_KEY",
  "IP_HASH_SALT",
] as const;

/**
 * Returns null in local dev when nothing is configured (the app then uses in-memory stand-ins).
 * Throws when production (`DEPLOY_ENV=production`) or a half-filled config is missing anything,
 * so a deploy never silently drops signups.
 */
export function readWaitlistConfig(env: Record<string, string | undefined>): WaitlistConfig | null {
  const get = (k: string) => env[k]?.trim() ?? "";
  const missing = REQUIRED.filter((k) => !get(k));
  if (missing.length === REQUIRED.length && env.DEPLOY_ENV !== "production") return null;
  if (missing.length > 0) throw new Error(`Waitlist config is missing: ${missing.join(", ")}`);

  if (!get("SLACK_WEBHOOK_URL").startsWith("https://hooks.slack.com/")) {
    throw new Error("SLACK_WEBHOOK_URL must start with https://hooks.slack.com/");
  }
  return {
    db: { resourceArn: get("DB_CLUSTER_ARN"), secretArn: get("DB_SECRET_ARN"), database: get("DB_NAME") },
    ses: { region: get("AWS_REGION"), from: get("SES_FROM"), replyTo: get("SES_REPLY_TO") },
    slackWebhookUrl: get("SLACK_WEBHOOK_URL"),
    turnstileSecret: get("TURNSTILE_SECRET_KEY"),
    ipHashSalt: get("IP_HASH_SALT"),
  };
}
