import { expect, test } from "@playwright/test";
import { anyAddressOrigin, localUrl } from "../lib/local";

// /studio/runs on a production build (`next build` then `next start`, or docker compose) must hydrate and leave its loading skeletons.
// It used to stay on them when opened at http://0.0.0.0:3000 (the "Network" address next prints): the CSP's upgrade-insecure-requests
// sent every /_next/static script to https, which a plain http server cannot answer, so React never ran. The page is checked on
// localhost and on 0.0.0.0. Needs the fixed dev session (no AUTH_SESSION_SECRET on web).

const base = localUrl(process.env.E2E_BASE_URL, "http://localhost:3000");

for (const [label, origin] of [["localhost", base], ["0.0.0.0", anyAddressOrigin(base)]] as const) {
  test(`/studio/runs leaves aria-busy on ${label}`, async ({ page }) => {
    const failed: string[] = [];
    page.on("requestfailed", (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith("/_next/")) failed.push(`${url.protocol}//${url.host}${url.pathname} ${r.failure()?.errorText ?? ""}`);
    });
    const res = await page.goto(`${origin}/studio/runs`);
    expect(res?.status(), "the page itself answers").toBe(200);
    test.skip(new URL(page.url()).pathname !== "/studio/runs", "sign-in is on (AUTH_SESSION_SECRET set); this check needs the fixed dev session");
    if (origin.startsWith("http:")) expect(res?.headers()["content-security-policy"] ?? "", "plain http must not ask for https subresources").not.toContain("upgrade-insecure-requests");
    await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    expect(failed, "no /_next asset may fail").toEqual([]);
  });
}
