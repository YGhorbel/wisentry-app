// Exit check 5 (brick 3): 375px, keyboard-only, reduced motion, and a turn right after `docker compose restart db`.
// Throwaway project id, never deletes rows. Usage: node tests/e2e/check5-ui.mjs
import { execSync } from "node:child_process";
import { chromium } from "@playwright/test";

const base = "http://localhost:3000";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const project = `ui-check-e2e-${Date.now().toString(36)}`;
execSync("docker compose up -d --no-deps --force-recreate web", { env: { ...process.env, DEV_PROJECT_ID: project }, stdio: "ignore" });
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/onboarding`)).status === 200) break; } catch {} await sleep(500); }

const out = [];
const rec = (name, pass, detail = "") => { out.push({ name, pass, detail }); console.log(`${pass ? "PASS" : "FAIL"}  ${name}  ${detail}`); };
const overflow = (page) => page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.body.scrollWidth - document.body.clientWidth }));
const browser = await chromium.launch({ channel: "chrome" });

// ---- 375px: no horizontal scroll through the flow, sheet open too
{
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${base}/onboarding`);
  await page.getByLabel("Your message").waitFor();
  const seen = [await overflow(page)];
  await page.getByLabel("Your message").fill("We make a sleep tracker for night-shift nurses, ThisIsAnUnbrokenWordThatCouldPushTheLayoutSidewaysAbcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  await page.getByRole("button", { name: "Send" }).click();
  await page.locator("[data-role=assistant]").first().waitFor({ timeout: 90_000 });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 90_000 });
  seen.push(await overflow(page));
  await page.getByRole("button", { name: /^Brief \(/ }).click();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(700); // slide-in finished
  seen.push(await overflow(page));
  const dlgOverflow = await page.getByRole("dialog").evaluate((e) => e.scrollWidth - e.clientWidth);
  seen.push({ doc: dlgOverflow, body: 0 });
  const dlg = await page.getByRole("dialog").boundingBox();
  const aside = await page.locator("aside").isVisible();
  rec("375px no horizontal scroll (page, after turn, sheet open)", seen.every((s) => s.doc <= 0 && s.body <= 0), JSON.stringify(seen));
  rec("375px sheet fits the viewport, desktop aside hidden", dlg.x >= 0 && dlg.x + dlg.width <= 375 && !aside, `sheet x=${dlg.x} w=${dlg.width} asideVisible=${aside}`);
  await page.screenshot({ path: "/tmp/claude-1000/e2e-375-sheet.png" });
  // keyboard: Esc closes the sheet and focus returns to the trigger
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const back = await page.evaluate(() => document.activeElement?.textContent ?? "");
  rec("sheet: Esc closes it and focus returns to the Brief button", /^Brief \(/.test(back), `focus=${back}`);
  await ctx.close();
}

// ---- keyboard only, desktop
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/onboarding`);
  await page.getByLabel("Your message").waitFor();
  const stops = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Tab"); stops.push(await page.evaluate(() => { const e = document.activeElement; return e?.id || (e?.textContent || e?.tagName || "").trim().slice(0, 30); })); }
  rec("keyboard: Tab order is message box, Continue, then the Brief panel (Send is disabled while empty)", stops[0] === "ob-message" && /Save my Brief as it is/.test(stops[1]) && /^Tap to add|\S/.test(stops[2]) && stops.length === 4, stops.join(" > "));
  await page.getByLabel("Your message").focus();
  await page.keyboard.type("A habit tracker for busy parents.");
  await page.keyboard.press("Enter");
  await page.locator("[data-role=assistant]").first().waitFor({ timeout: 90_000 });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 90_000 });
  const sent = await page.locator("[data-role=user]").first().innerText();
  const left = await page.getByLabel("Your message").inputValue();
  rec("keyboard: Enter sends (bubble shows the text, box is empty) and a reply streams in", /A habit tracker for busy parents\./.test(sent) && left === "", `box="${left}"`);
  // chip by keyboard, if one is shown
  const chip = page.getByRole("group", { name: "Quick replies" }).getByRole("button").first();
  if (await chip.count()) {
    await chip.focus(); await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "ob-message", null, { timeout: 5000 }).then(() => rec("keyboard: chip activates and focus returns to the input", true, "focus=ob-message"), async () => rec("keyboard: chip activates and focus returns to the input", false, `focus=${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}`));
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 90_000 });
  } else rec("keyboard: chip activates and focus returns to the input", false, "no chip shown by the Guide");
  // inline edit by keyboard
  const edit = page.locator("aside [data-field=audience] button").first();
  await edit.focus(); await page.keyboard.press("Enter");
  const editing = await page.getByLabel("Edit Audience").first().isVisible();
  await page.keyboard.press("Escape");
  const refocus = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
  rec("keyboard: Enter opens inline edit, Esc cancels and focus returns", editing && /^Edit Audience/.test(refocus), `focus=${refocus}`);
  let body = null;
  await page.route("**/api/onboarding/turn", (route) => { body = route.request().postData(); return route.continue(); });
  await page.getByRole("button", { name: "Save my Brief as it is" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 90_000 }).catch(() => {});
  rec("Save my Brief as it is: keyboard-activated, posts {continue:true}", body === '{"continue":true}', `body=${body}`);
  await ctx.close();
}

// ---- reduced motion
{
  const measure = async (reducedMotion) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, reducedMotion });
    const page = await ctx.newPage();
    await page.goto(`${base}/onboarding`);
    await page.getByRole("button", { name: /^Brief \(/ }).click();
    await page.getByRole("dialog").waitFor();
    const motion = await page.evaluate(() => {
      const ms = (v) => v.split(",").map((x) => parseFloat(x) * (x.trim().endsWith("ms") ? 1 : 1000));
      const els = [...document.querySelectorAll("*")];
      const bad = els.filter((e) => { const s = getComputedStyle(e); return ms(s.transitionDuration).some((d) => d > 1) || (s.animationName !== "none" && ms(s.animationDuration).some((d) => d > 1)); });
      return { total: els.length, bad: bad.slice(0, 4).map((e) => e.tagName + "." + String(e.className).slice(0, 30)), badCount: bad.length };
    });
    await ctx.close();
    return motion;
  };
  const control = await measure("no-preference");
  const reduced = await measure("reduce");
  rec("prefers-reduced-motion: motion exists without the preference and none remains with it", control.badCount > 0 && reduced.badCount === 0, `control=${control.badCount} reduced=${JSON.stringify(reduced)}`);
}

// ---- turn right after `docker compose restart db` (the Continue click above finalised the first project, so this one gets its own)
{
  execSync("docker compose up -d --no-deps --force-recreate web", { env: { ...process.env, DEV_PROJECT_ID: `${project}-db`.slice(0, 40) }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/onboarding`)).status === 200) break; } catch {} await sleep(500); }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/onboarding`);
  await page.getByLabel("Your message").waitFor();
  execSync("docker compose restart db", { stdio: "ignore" });
  const t0 = Date.now();
  await page.getByLabel("Your message").fill("I run a small shop selling tea to students.");
  await page.getByRole("button", { name: "Send" }).click();
  let state = "hung";
  try {
    await page.waitForFunction(() => document.querySelector("[data-role=assistant]") || document.querySelector('[role=alert]'), null, { timeout: 60_000 });
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 60_000 });
    state = (await page.locator('[role=alert]').count()) ? "error shown" : "reply";
  } catch {}
  const first = state;
  let recovered = "n/a";
  if (state === "error shown") { await page.getByRole("button", { name: "Try again" }).click().catch(() => {}); try { await page.locator("[data-role=assistant]").first().waitFor({ timeout: 60_000 }); recovered = "retry worked"; } catch { recovered = "retry failed"; } }
  rec("turn right after db restart: calm error or reply, never hangs, and a retry then works", first !== "hung" && (first === "reply" || recovered === "retry worked"), `${first}, ${((Date.now() - t0) / 1000).toFixed(1)}s, ${recovered}`);
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ passed: out.filter((o) => o.pass).length, failed: out.filter((o) => !o.pass).map((o) => o.name) }));
