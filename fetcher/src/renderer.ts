import { randomBytes, randomUUID } from "node:crypto";
import { Configuration, LogLevel, PlaywrightCrawler, Request, log } from "@crawlee/playwright";
import type { Route } from "playwright";
import { checkRequestUrl, isAllowedResourceType, type GuardVerdict, type Lookup } from "./guard";
import { robotsAllows } from "./robots";
import type { RenderFailure, RenderResult } from "./server";

export const USER_AGENT = "WisentryBot/0.1 (+https://wisentry.us)";
const MAX_HTML_CHARS = 3_000_000;
const MAX_VISIBLE_CHARS = 200_000;
const MAX_REDIRECTS = 5;
const MAX_SUBRESOURCE_HOPS = 3;
const SYNTHETIC = "x-wisentry-synthetic";
const DEFAULT_TOTAL_TIMEOUT_MS = 70_000; // longer than navigation (20 s) plus settling, so a caller never gives up before the handler does

export type RendererOptions = {
  lookup: Lookup;
  /** Defaults to the real guard. The e2e tests substitute one that also admits their local test server. */
  checkUrl?: (url: string) => Promise<GuardVerdict>;
  /** Only for containers that cannot use Chromium's own sandbox. Off by default. */
  noSandbox?: boolean;
  totalTimeoutMs?: number;
  /** Called once if the crawler stops without being asked to (the process should exit so an orchestrator restarts it). */
  onDeath?: () => void;
  /** Test hook: where robots.txt is fetched from. Defaults to fetch(). */
  fetchText?: (url: string) => Promise<{ status: number; body: string } | null>;
};

type Pending = { resolve: (r: RenderResult) => void };

/**
 * One long-lived Crawlee PlaywrightCrawler. Crawlee's anti-blocking features are deliberately off:
 * no fingerprint spoofing, no proxies, no session rotation, no retry-on-blocked. A 403 or 429 is a failure, not an obstacle.
 * robots.txt is checked here (not by Crawlee) so its fetch goes through the same URL guard as everything else.
 */
log.setLevel(LogLevel.OFF); // Crawlee logs request URLs; this service logs its own URL-free lines instead

export class CrawleeRenderer {
  private crawler: PlaywrightCrawler | null = null;
  private runPromise: Promise<unknown> | null = null;
  private readonly pending = new Map<string, Pending>();
  // Per-process secret: a hostile server cannot forge our internal redirect marker without knowing it.
  private readonly nonce = randomBytes(12).toString("hex");
  private dead = false;
  private closing = false;
  private readonly routed = new WeakSet<object>();
  private readonly hops = new WeakMap<object, number>();
  private readonly last = new WeakMap<object, { status: number; type: string }>();
  private readonly check: (url: string) => Promise<GuardVerdict>;
  private readonly fetchText: NonNullable<RendererOptions["fetchText"]>;

  constructor(private readonly opts: RendererOptions) {
    this.check = opts.checkUrl ?? ((u) => checkRequestUrl(u, opts.lookup));
    this.fetchText = opts.fetchText ?? ((u) => this.defaultFetchText(u));
  }

  private async defaultFetchText(url: string): Promise<{ status: number; body: string } | null> {
    let current = url;
    for (let hop = 0; hop < 3; hop++) {
      if (!(await this.check(current)).ok) return null;
      const res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(5000), headers: { "user-agent": USER_AGENT } });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, current).toString();
        continue;
      }
      const body = (await res.text()).slice(0, 500_000);
      return { status: res.status, body };
    }
    return null;
  }

  private settle(key: string, r: RenderResult) {
    const p = this.pending.get(key);
    if (p) {
      this.pending.delete(key);
      p.resolve(r);
    }
  }


  /**
   * Chromium follows HTTP redirects without asking Playwright, so a 302 to a private address would be fetched before any guard
   * saw it (scripts, XHR and navigations alike). Every request is therefore fetched here with redirects off and each hop is
   * checked. Sub-resources follow their (checked) hops here; a navigation redirect is replayed as a client-side navigation so
   * the page URL ends up at the real destination and that navigation is routed and checked again.
   */
  private async handleRoute(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() !== "GET" || !isAllowedResourceType(req.resourceType()) || !(await this.check(req.url())).ok) return route.abort("blockedbyclient");
    let owner: object;
    try {
      owner = req.frame().page() ?? (route as unknown as object);
    } catch {
      owner = route as unknown as object;
    }
    let url = req.url();
    let resp = await route.fetch({ maxRedirects: 0, timeout: 15_000 }).catch(() => null);
    for (let hop = 0; resp; hop++) {
      const location = resp.headers()["location"];
      if (!(resp.status() >= 300 && resp.status() < 400 && location)) break;
      const target = new URL(location, url).toString();
      if (!(await this.check(target)).ok) return route.abort("blockedbyclient");
      if (req.isNavigationRequest()) {
        const n = (this.hops.get(owner) ?? 0) + 1;
        this.hops.set(owner, n);
        if (n > MAX_REDIRECTS) return route.abort("blockedbyclient");
        const safe = JSON.stringify(target).replace(/</g, "\\u003c");
        return route.fulfill({ status: 200, contentType: "text/html", headers: { [SYNTHETIC]: this.nonce }, body: `<!doctype html><meta name="wisentry-redirect" content="${this.nonce}"><script>location.replace(${safe})</script>` });
      }
      if (hop >= MAX_SUBRESOURCE_HOPS) return route.abort("blockedbyclient");
      url = target;
      resp = await route.fetch({ url: target, maxRedirects: 0, timeout: 15_000 }).catch(() => null);
    }
    if (!resp) return route.abort("failed");
    if (Number(resp.headers()["content-length"] ?? 0) > MAX_HTML_CHARS) return route.abort("failed"); // do not buffer huge bodies
    return route.fulfill({ response: resp });
  }

  private build(): PlaywrightCrawler {
    return new PlaywrightCrawler(
      {
        keepAlive: true,
        maxConcurrency: 2,
        maxRequestRetries: 0,
        navigationTimeoutSecs: 20,
        requestHandlerTimeoutSecs: 50,
        useSessionPool: false,
        persistCookiesPerSession: false,
        retryOnBlocked: false,
        browserPoolOptions: {
          useFingerprints: false,
          retireBrowserAfterPageCount: 20,
          // Every page gets its own context: no shared cookies, storage or counters between concurrent renders; no service workers.
          prePageCreateHooks: [(_id: string, _ctl: unknown, pageOptions?: Record<string, unknown>) => { if (pageOptions) pageOptions.serviceWorkers = "block"; }] as never,
        },
        launchContext: {
          useIncognitoPages: true,
          userAgent: USER_AGENT,
          launchOptions: { headless: true, args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", ...(this.opts.noSandbox ? ["--no-sandbox"] : [])] },
        },
        preNavigationHooks: [
          async ({ page }) => {
            // Routes live on the CONTEXT, so popups, iframes and every other page it opens are guarded too.
            const ctx = page.context();
            if (this.routed.has(ctx)) return;
            this.routed.add(ctx);
            await ctx.route("**/*", (route) => this.handleRoute(route));
            await ctx.routeWebSocket("**/*", (ws) => ws.close());
            // Playwright cannot route SharedWorker traffic, so the page is not allowed to create one.
            await ctx.addInitScript(() => { try { delete (window as unknown as Record<string, unknown>).SharedWorker; } catch { /* already absent */ } });
            ctx.on("page", (p) => {
              p.on("download", (d) => void d.cancel().catch(() => {}));
              // A page with an opener is a popup (window.open, target=_blank): never wanted. Crawlee's own pages have no opener.
              void p.opener().then((o) => o && p.close()).catch(() => {});
            });
            page.on("download", (d) => void d.cancel().catch(() => {}));
          },
          async ({ page }) => {
            this.hops.delete(page);
            page.on("response", (r) => {
              if (r.request().isNavigationRequest() && r.frame() === page.mainFrame() && r.headers()[SYNTHETIC] !== this.nonce) this.last.set(page, { status: r.status(), type: (r.headers()["content-type"] ?? "").toLowerCase() });
            });
          },
        ],
        requestHandler: async ({ request, page, response }) => {
          const key = request.uniqueKey;
          void response;
          if (!this.pending.has(key)) return; // the caller already gave up: do not spend a slot on it
          // Follow our own synthetic redirects (each hop is re-checked by the route handler) until a real page is showing.
          for (let i = 0; i <= MAX_REDIRECTS; i++) {
            const synthetic = await page.evaluate((n) => document.querySelector('meta[name="wisentry-redirect"]')?.getAttribute("content") === n, this.nonce).catch(() => true); // mid-navigation: look again
            if (!synthetic) break;
            const from = page.url();
            await page.waitForURL((u) => u.toString() !== from, { timeout: 10_000 }).catch(() => {});
          }
          if (await page.evaluate((n) => document.querySelector('meta[name="wisentry-redirect"]')?.getAttribute("content") === n, this.nonce).catch(() => true)) return this.settle(key, { ok: false, reason: "render_failed" });
          const seen = this.last.get(page);
          const status = seen?.status ?? 0;
          if (status >= 400 || status === 0) return this.settle(key, { ok: false, reason: "http_error", status });
          const type = seen?.type ?? "";
          if (!type.includes("text/html") && !type.includes("application/xhtml")) return this.settle(key, { ok: false, reason: "bad_content_type" });
          await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
          await settleDom(page);
          const finalUrl = page.url();
          if (!(await this.check(finalUrl)).ok) return this.settle(key, { ok: false, reason: "blocked_address" });
          const html = await page.content();
          if (html.length > MAX_HTML_CHARS) return this.settle(key, { ok: false, reason: "too_large" });
          const visibleText = (await page.evaluate(() => document.body?.innerText ?? "")).slice(0, MAX_VISIBLE_CHARS);
          this.settle(key, { ok: true, finalUrl, status, html, visibleText });
        },
        failedRequestHandler: async ({ request }) => {
          const msg = request.errorMessages?.join(" ") ?? "";
          this.settle(request.uniqueKey, { ok: false, reason: /timeout/i.test(msg) ? "timeout" : "render_failed" });
        },
      },
      new Configuration({ persistStorage: false, purgeOnStart: true }),
    );
  }

  async start() {
    if (this.crawler) return;
    this.crawler = this.build();
    this.runPromise = this.crawler
      .run()
      .catch((e) => console.warn(JSON.stringify({ level: "warn", step: "crawler", errClass: e instanceof Error ? e.constructor.name : typeof e })))
      .finally(() => {
        if (this.closing) return;
        this.dead = true; // render() now fails fast and /health reports unhealthy instead of every request timing out
        console.error(JSON.stringify({ level: "error", step: "crawler", msg: "crawler stopped unexpectedly" }));
        this.opts.onDeath?.();
      });
  }

  healthy(): boolean {
    return !this.dead;
  }

  async render(url: string): Promise<RenderResult> {
    if (this.dead) return { ok: false, reason: "render_failed" };
    if (!this.crawler) await this.start();
    const verdict = await this.check(url);
    if (!verdict.ok) return { ok: false, reason: verdict.reason };
    const robots = await this.fetchText(new URL("/robots.txt", url).toString()).catch(() => null);
    if (robots && robots.status === 200 && !robotsAllows(robots.body, "WisentryBot", new URL(url).pathname + new URL(url).search)) return { ok: false, reason: "robots_disallowed" };

    const key = randomUUID();
    const done = new Promise<RenderResult>((resolve) => this.pending.set(key, { resolve }));
    const timer = setTimeout(() => this.settle(key, { ok: false, reason: "timeout" as RenderFailure }), this.opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS);
    try {
      await this.crawler!.addRequests([new Request({ url, uniqueKey: key })]);
      return await done;
    } finally {
      clearTimeout(timer);
      this.pending.delete(key);
    }
  }

  async close() {
    this.closing = true;
    await this.crawler?.teardown().catch(() => {});
    await this.runPromise;
    this.crawler = null;
  }
}

/** Wait until the visible text stops changing (up to 5 s) so late client-side rendering is captured. */
async function settleDom(page: import("playwright").Page) {
  let last = -1;
  for (let i = 0; i < 10; i++) {
    const len = await page.evaluate(() => document.body?.innerText.length ?? 0).catch(() => 0);
    if (len === last && len > 0) return;
    last = len;
    await page.waitForTimeout(500);
  }
}
