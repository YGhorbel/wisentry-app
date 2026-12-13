import { expect, test, type Locator, type Page } from "@playwright/test";
import { localUrl, testEmail } from "../lib/local";
import { waitForMail, waitForSignInLink } from "../lib/mailpit";

/**
 * The alpha path (issue #203), one test per step, in order, as one founder in one browser context. It runs against `docker compose up`
 * on this machine only and is expected to stay red until every alpha brick has landed: a failing step skips the steps after it.
 * Selectors follow the visible text of the app, so a copy change in a brick shows up here as a red step.
 */
const BASE = localUrl(process.env.E2E_BASE_URL, "http://localhost:3000");
const MAILPIT = localUrl(process.env.E2E_MAILPIT_URL, "http://localhost:8025");
const RUN = Date.now().toString(36);
const EMAIL = testEmail(process.env.E2E_EMAIL, RUN);
const RUN_START = new Date(Date.now() - 2_000); // a little slack for the Mailpit clock

const GUIDE_MS = 120_000; // one Guide or Studio turn on free models
const MAX_GUIDE_TURNS = 6; // turns allowed before the Guide must propose a class
const PROMPT = "We make a sleep tracker app for night-shift nurses. People buy it for themselves on their phones.";
const FALLBACK_ANSWER = "Night-shift nurses who want better sleep between shifts.";
const STUDIO_QUESTION = "Which competitors do AI answers name next to us, and where does that come from?";
const CLASS_CHIP = /\((B2C|B2B|B2B2C)\)$/;
const GUIDE_FAILED = "The Guide could not answer. Try again.";
const CONSENT_TITLE = "Before the Guide starts"; // COPY.consentTitle, the h2 that names the consent region
/**
 * Founder msg 604, option (c): on a fresh project no UI starts a run, so a check that needs run data can never pass. Each such check is
 * its own `test.fixme` step ("4b", "5b", "6b") right after the step it belongs to, so the steps around it still run. Remove the fixme
 * once a "Run now" control exists.
 */
const NEEDS_RUN = "needs a Run now control (future brick); founder msg 604";

test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ baseURL: BASE })).newPage();
});

test.afterAll(async () => {
  await page?.context().close();
});

/**
 * Runs one Guide turn: `act` sends it, then this waits for a new Guide bubble and for the thread to stop being busy. A new founder's
 * first turn is refused with consent_required (A1): the consent step shows instead, "I agree" accepts it and the app resends the turn.
 */
async function guideTurn(act: () => Promise<void>): Promise<void> {
  const replies = page.locator("[data-role=assistant]");
  const failed = page.getByText(GUIDE_FAILED);
  const consent = page.getByRole("region", { name: CONSENT_TITLE });
  const before = await replies.count();
  await act();
  await expect(replies.nth(before).or(failed).or(consent).first()).toBeVisible({ timeout: GUIDE_MS });
  if (await consent.isVisible()) {
    await consent.getByRole("button", { name: "I agree", exact: true }).click();
    await expect(consent, "the consent was not saved").toHaveCount(0, { timeout: 30_000 });
    await expect(replies.nth(before).or(failed).first()).toBeVisible({ timeout: GUIDE_MS });
  }
  await expect(failed, "the Guide turn failed (a 502 from the gateway, or a turn that ended canceled)").toHaveCount(0);
  await expect(page.getByRole("log", { name: "Conversation" })).not.toHaveAttribute("aria-busy", "true", { timeout: GUIDE_MS });
}

/** Answers whatever the Guide asked, without finishing onboarding: a quick reply when there is a safe one, else a short sentence. */
async function answerGuide(): Promise<void> {
  const chips = page.getByRole("group", { name: "Quick replies" }).getByRole("button");
  const safe: Locator[] = [
    chips.filter({ hasText: /^Yes, that's right$/ }),
    chips.filter({ hasText: /^Find my audience$/ }),
    chips.filter({ hasText: /^Skip this$/ }),
  ];
  for (const chip of safe) {
    if (await chip.first().isVisible()) return guideTurn(() => chip.first().click());
  }
  await guideTurn(async () => {
    await page.getByLabel("Your message").fill(FALLBACK_ANSWER);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  });
}

test("1. sign in with a magic link read from Mailpit", async () => {
  const since = new Date(Date.now() - 2_000);
  await page.goto("/signin?next=/onboarding");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" }), "sign-in is off: set AUTH_SESSION_SECRET for web").toBeVisible();
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");

  const link = await waitForSignInLink(MAILPIT, BASE, EMAIL, since);
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in to Wisentry" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("2. send one prompt about the business", async () => {
  await expect(page.getByRole("heading", { level: 1, name: "Tell us what you're building" })).toBeVisible();
  await guideTurn(async () => {
    await page.getByLabel("Your message").fill(PROMPT);
    await page.getByRole("button", { name: "Send", exact: true }).click();
  });
  await expect(page.locator("[data-role=user]").first()).toContainText(PROMPT);
});

test("3. the Guide proposes a class and the founder confirms it", async () => {
  test.setTimeout((MAX_GUIDE_TURNS + 1) * GUIDE_MS + 60_000);
  const classChips = page.getByRole("group", { name: "Quick replies" }).getByRole("button", { name: CLASS_CHIP });
  for (let turn = 0; turn < MAX_GUIDE_TURNS && !(await classChips.first().isVisible()); turn++) await answerGuide();
  await expect(classChips.first(), `the Guide did not propose a class within ${MAX_GUIDE_TURNS} turns (C4)`).toBeVisible();

  // The proposed class is the first chip (the Guide orders them by its guess).
  const proposed = (await classChips.first().innerText()).trim();
  await guideTurn(() => classChips.first().click());
  await expect(page.locator("[data-role=user]").last()).toContainText(proposed);
  await expect(classChips).toHaveCount(0);
});

test("4. /dashboard shows live data with no SAMPLE label", async () => {
  await page.goto("/dashboard");
  await expect(page, "signed in, so /dashboard must not redirect to /signin").toHaveURL(/\/dashboard$/);
  // DataModeBadge (B4): the header says "Live"; a widget with rows says "Live, updated <date>".
  await expect(page.getByRole("banner").getByText(/^Live(, updated .+)?$/), "the board is not live: DASHBOARD_SOURCE=live on web").toBeVisible();
  await expect(page.getByText(/\bsample/i), "a SAMPLE label is still on the live board").toHaveCount(0);
});

// Skipped: needs a Run now control (future brick); founder msg 604. A widget only has rows after a visibility run.
test.fixme(`4b. a dashboard widget shows live rows (${NEEDS_RUN})`, async () => {
  await expect(page.getByText(/^Live, updated /).first(), "no widget shows live rows for this project yet").toBeVisible({ timeout: 60_000 });
});

test("5. Studio answers the question", async () => {
  await page.goto("/studio");
  await page.getByLabel("Your question").fill(STUDIO_QUESTION);
  await page.getByRole("button", { name: "Send", exact: true }).click();

  // Any settled answer counts here, in the Conversation log or in the Result panel (ResultPanel.tsx, an <aside aria-label="Result">,
  // where PlaygroundView renders an AnswerState or a ResultBody): a quote chip, a result card, a result title (h2), or an AnswerState
  // status ("No answers collected yet", "I can't answer that yet"). An ErrorState (role alert) also settles the turn, so the alert check
  // below names the failure. Alerts are only looked for in these two areas: the page also has Next's empty route announcer alert.
  const log = page.getByRole("log", { name: "Conversation" });
  const panel = page.getByRole("complementary", { name: "Result" });
  const done = (area: Locator) => area.getByRole("status").filter({ hasNotText: "Building your chart..." }).or(area.getByRole("alert"));
  const settled = page
    .locator("q")
    .or(log.getByRole("button", { name: /Open$/ }))
    .or(panel.getByRole("heading", { level: 2 }))
    .or(done(log))
    .or(done(panel));
  await expect(settled.first(), "Studio did not answer").toBeVisible({ timeout: GUIDE_MS });
  await expect(log.getByRole("alert").or(panel.getByRole("alert")), "the Studio answer is an error").toHaveCount(0);
  await expect(log.getByText(/\bsample/i).or(panel.getByText(/\bsample/i)), "the answer is sample data").toHaveCount(0);
});

// Skipped: needs a Run now control (future brick); founder msg 604. Evidence quotes come from stored AI answers, which a run collects.
test.fixme(`5b. the Studio answer carries an evidence quote (${NEEDS_RUN})`, async () => {
  // Evidence is a quote chip (EvidenceChip renders the quote in <q>), in the answer or in the result panel its card opens.
  const quote = page.locator("q");
  const card = page.getByRole("log", { name: "Conversation" }).getByRole("button", { name: /Open$/ });
  await expect(quote.or(card).first(), "Studio did not answer with evidence").toBeVisible({ timeout: GUIDE_MS });
  if (!(await quote.first().isVisible())) await card.first().click();
  await expect(quote.first(), "the answer carries no evidence quote").toBeVisible();
});

test("6. Inbox opens with no sample rows", async () => {
  await page.goto("/studio/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect(page.getByText(/^Sample data\./), "the inbox shows sample rows").toHaveCount(0);
  await expect(page.getByRole("alert"), "the inbox did not load").toHaveCount(0);
});

// Skipped: needs a Run now control (future brick); founder msg 604. An item with Approve and Decline is a quote gate (an insight run)
// or a class change request; this spec makes neither, so a fresh project has none.
test.fixme(`6b. Inbox: Approve one item and Decline another (${NEEDS_RUN})`, async () => {
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  const decline = page.getByRole("button", { name: "Decline", exact: true });
  await expect
    .poll(() => approve.count(), { message: "needs two open items with Approve and Decline", timeout: 60_000 })
    .toBeGreaterThanOrEqual(2);

  const approved = page.getByText("Approved", { exact: true });
  const declined = page.getByText("Declined", { exact: true });
  await test.step("Approve", async () => {
    const before = await approved.count();
    await approve.first().click();
    await expect(approved).toHaveCount(before + 1);
  });
  await test.step("Decline", async () => {
    const before = await declined.count();
    await decline.first().click();
    await expect(declined).toHaveCount(before + 1);
  });
  await expect(page.getByRole("alert"), "an answer was not saved").toHaveCount(0);
});

test("7. a digest email arrives in Mailpit", async () => {
  test.fixme(
    true,
    "Not built: no digest sender exists on any branch, and docs/agents-system/04-build-order.md:192 (GTM item 4) says the digest ships after 8g and Z. Waits on a founder decision (A8).",
  );
  // When A8 lands: trigger the dev "send digest now" here, then read it. It goes only to the verified account email.
  const text = await waitForMail(MAILPIT, { to: EMAIL, since: RUN_START, subject: (s) => /digest/i.test(s), timeoutMs: 60_000 });
  expect(text, "the digest has no opt-out link").toMatch(/opt out|unsubscribe/i);
});
