import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirstRunStatus, FIRST_RUN_POLL_MS, FIRST_RUN_MAX_POLLS } from "@/components/onboarding/FirstRunStatus";
import { COPY } from "@/components/onboarding/copy";

const running = { status: "running", steps: { seed: { state: "done" } }, startedAt: "2026-11-19T09:00:00.000Z" };
const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } }, startedAt: "2026-11-19T09:00:00.000Z", finishedAt: "2026-11-19T09:01:00.000Z" };
const failed = { status: "failed", steps: { seed: { state: "done" }, crawl: { state: "failed", code: "crawl_error" }, gsc: { state: "skipped", code: "not_connected" } } };

const queue = (...bodies: Array<unknown | number>) => {
  const fn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
    const next = bodies.length > 1 ? bodies.shift() : bodies[0];
    return typeof next === "number" ? Response.json({ error: "x" }, { status: next }) : Response.json(next);
  });
  return fn;
};
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(FIRST_RUN_POLL_MS); }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("FirstRunStatus", () => {
  it("reads the status from the gateway, shows running per step, then stops polling once done", async () => {
    const fetchFn = queue(running, running, done);
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(fetchFn.mock.calls[0]![0]).toBe("/api/projects/first-run");
    expect(fetchFn.mock.calls[0]![1]?.method ?? "GET").toBe("GET");
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.steps.crawl)).toBeTruthy();
    expect(screen.getAllByText(COPY.firstRun.working).length).toBe(2);
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.codes.no_site)).toBeTruthy();
    const calls = fetchFn.mock.calls.length;
    await tick();
    await tick();
    expect(fetchFn.mock.calls.length).toBe(calls);
  });

  it("links to the board route only", async () => {
    render(<FirstRunStatus fetchFn={queue(done) as unknown as typeof fetch} />);
    await flush();
    const link = screen.getByRole("link", { name: COPY.firstRun.board });
    expect(link.getAttribute("href")).toBe("/dashboard");
  });

  it("shows a failed run with the failed step, and stops", async () => {
    const fetchFn = queue(failed);
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.failed)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.codes.crawl_error)).toBeTruthy();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("keeps polling while not started, up to a cap, then says so", async () => {
    const fetchFn = queue({ status: "not_started" });
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.notStarted)).toBeTruthy();
    for (let i = 0; i < FIRST_RUN_MAX_POLLS + 3; i++) await tick();
    expect(fetchFn).toHaveBeenCalledTimes(FIRST_RUN_MAX_POLLS);
    expect(screen.getByText(COPY.firstRun.slow)).toBeTruthy();
  });

  it("an unknown body, an error or a network failure shows the unavailable line, never the body", async () => {
    for (const fetchFn of [
      queue({ status: "done", steps: { seed: { state: "done", message: "<img src=x onerror=alert(1)>" } } }),
      queue(502),
      vi.fn(async () => { throw new Error("offline"); }),
    ]) {
      const { container, unmount } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
      await flush();
      expect(screen.getByText(COPY.firstRun.unavailable)).toBeTruthy();
      expect(container.querySelector("img")).toBeNull();
      unmount();
    }
  });

  it("a step outside the class pack says it is not part of the plan, not a bare Skipped", async () => {
    const outside = { ...done, steps: { ...done.steps, gsc: { state: "skipped", code: "not_in_pack" } } };
    render(<FirstRunStatus fetchFn={queue(outside) as unknown as typeof fetch} />);
    await flush();
    const gsc = document.querySelector('[data-step="gsc"]')!;
    expect(gsc.textContent).toContain(COPY.firstRun.codes.not_in_pack);
    expect(gsc.textContent).not.toMatch(/Skipped$/);
    expect(COPY.firstRun.codes.not_in_pack).toMatch(/business class/);
  });

  it("shows the class pack the run started under by name", async () => {
    for (const [ref, cls] of [["b2c@1", "b2c"], ["b2b@1", "b2b"], ["b2b2c@2", "b2b2c"]] as const) {
      const { unmount } = render(<FirstRunStatus fetchFn={queue({ ...done, packRef: ref }) as unknown as typeof fetch} />);
      await flush();
      expect(screen.getByText(COPY.firstRun.pack(COPY.firstRun.packs[cls]))).toBeTruthy();
      expect(document.body.textContent).not.toContain(ref);
      unmount();
    }
  });

  it("shows no pack line when the run has no pack ref (rows from before 0045)", async () => {
    render(<FirstRunStatus fetchFn={queue(done) as unknown as typeof fetch} />);
    await flush();
    for (const name of Object.values(COPY.firstRun.packs)) expect(screen.queryByText(COPY.firstRun.pack(name))).toBeNull();
  });

  it("no_class asks the founder to confirm the class first, and stops polling", async () => {
    const fetchFn = queue({ status: "not_started", code: "no_class" });
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.noClass)).toBeTruthy();
    expect(screen.queryByText(COPY.firstRun.notStarted)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when the first run is not available (404)", async () => {
    const fetchFn = queue(404);
    const { container } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(container.textContent).toBe("");
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("no_class copy is plain wording that points to the class buttons, with no placeholder", () => {
    expect(COPY.firstRun.noClass).not.toMatch(/PLACEHOLDER/);
    for (const c of Object.values(COPY.firstRun.classRefusals)) expect(c).not.toMatch(/PLACEHOLDER/);
    expect(COPY.firstRun.classRetry).not.toMatch(/PLACEHOLDER/);
  });

  it("stops polling on unmount", async () => {
    const fetchFn = queue(running);
    const { unmount } = render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    unmount();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("FirstRunStatus: confirming the class after onboarding (A3 x C4)", () => {
  const noClass = { status: "not_started", code: "no_class" };
  const started = { status: "running", steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };
  /** GET answers come from `gets` in order (the last one repeats); POST answers from `post`. */
  const routes = (gets: unknown[], post: () => Response | Promise<Response>) => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    if (url === "/api/projects/first-run/class" && init?.method === "POST") return post();
    const next = gets.length > 1 ? gets.shift() : gets[0];
    return Response.json(next);
  });
  const pick = async (label: string) => { await act(async () => { screen.getByRole("button", { name: label }).click(); }); await flush(); };

  it("shows the Guide's three class buttons by name when the run stopped on no_class", async () => {
    render(<FirstRunStatus fetchFn={routes([noClass], () => Response.json({})) as unknown as typeof fetch} />);
    await flush();
    for (const label of Object.values(COPY.firstRun.packs)) expect(screen.getByRole("button", { name: label })).toBeTruthy();
  });

  it("shows no class buttons while the run works or once it is done", async () => {
    for (const body of [running, done]) {
      const { unmount } = render(<FirstRunStatus fetchFn={queue(body) as unknown as typeof fetch} />);
      await flush();
      expect(screen.queryByRole("button", { name: COPY.firstRun.packs.b2b })).toBeNull();
      unmount();
    }
  });

  it("a pick posts only the class, shows the started run and polls again until it is done", async () => {
    const fetchFn = routes([noClass, started, done], () => Response.json({ outcome: "started", view: started }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await pick(COPY.firstRun.packs.b2b);
    const post = fetchFn.mock.calls.find(([u, i]) => u === "/api/projects/first-run/class" && i?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ class: "b2b" });
    expect((post[1]!.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.pack(COPY.firstRun.packs.b2b))).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.packs.b2c })).toBeNull();
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
  });

  it("already: the run started elsewhere, the panel shows it and polls on", async () => {
    const fetchFn = routes([noClass, done], () => Response.json({ outcome: "already", view: started }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await pick(COPY.firstRun.packs.b2c);
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
  });

  it("a different stored class waits for the inbox approval: the panel says so and hides the buttons", async () => {
    render(<FirstRunStatus fetchFn={routes([noClass], () => Response.json({ outcome: "change_requested" }, { status: 202 })) as unknown as typeof fetch} />);
    await flush();
    await pick(COPY.firstRun.packs.b2b2c);
    expect(screen.getByText(COPY.firstRun.classChangeRequested)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.packs.b2b })).toBeNull();
  });

  it("a refusal shows its fixed line and keeps the buttons (consent refusals switch to the consent view)", async () => {
    for (const [status, error] of [[409, "onboarding"], [409, "busy"], [409, "daily_limit"]] as const) {
      const { unmount } = render(<FirstRunStatus fetchFn={routes([noClass], () => Response.json({ error }, { status })) as unknown as typeof fetch} />);
      await flush();
      await pick(COPY.firstRun.packs.b2c);
      expect(screen.getByText(COPY.firstRun.classRefusals[error])).toBeTruthy();
      expect((screen.getByRole("button", { name: COPY.firstRun.packs.b2c }) as HTMLButtonElement).disabled).toBe(false);
      unmount();
    }
  });

  it("a pick refused for consent switches to the consent view; a 403 that carries the version is the version the consent step accepts", async () => {
    const consentFetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ accepted: true, version: "2026-11-16" }));
    vi.stubGlobal("fetch", consentFetch);
    try {
      const fetchFn = routes([noClass, noClass], () => Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 }));
      render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
      await flush();
      await pick(COPY.firstRun.packs.b2c);
      expect(screen.getByText(COPY.firstRun.consentRequired)).toBeTruthy();
      expect(screen.queryByRole("button", { name: COPY.firstRun.packs.b2c })).toBeNull();
      await act(async () => { screen.getByRole("button", { name: COPY.firstRun.openTerms }).click(); });
      await act(async () => { screen.getByRole("button", { name: COPY.consentAccept }).click(); });
      await flush();
      // The version came with the 403, so the consent step posts it without reading GET /api/consent first.
      expect(consentFetch.mock.calls.map(([u, i]) => [u, i?.method])).toEqual([["/api/consent", "POST"]]);
      expect(JSON.parse(String(consentFetch.mock.calls[0]![1]!.body))).toEqual({ version: "2026-11-16" });
      expect(screen.getByRole("button", { name: COPY.firstRun.packs.b2c })).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
  });

  it("no_class again, an unknown body, an error or a network failure shows the retry line, never the body", async () => {
    for (const post of [
      () => Response.json({ outcome: "no_class", view: noClass }),
      () => Response.json({ outcome: "started", view: { status: "done", steps: { seed: { state: "done", message: "<img src=x onerror=alert(1)>" } } } }),
      () => Response.json({ error: "<img src=x>" }, { status: 409 }),
      () => Response.json({ error: "x" }, { status: 502 }),
      () => { throw new Error("offline"); },
    ]) {
      const { container, unmount } = render(<FirstRunStatus fetchFn={routes([noClass], post) as unknown as typeof fetch} />);
      await flush();
      await pick(COPY.firstRun.packs.b2b);
      expect(screen.getByText(COPY.firstRun.classRetry)).toBeTruthy();
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("button", { name: COPY.firstRun.packs.b2b })).toBeTruthy();
      unmount();
    }
  });

  it("the buttons are disabled while a pick is saving, so one pick sends one POST", async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = routes([noClass], () => new Promise<Response>((r) => { release = r; }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await pick(COPY.firstRun.packs.b2b);
    expect((screen.getByRole("button", { name: COPY.firstRun.packs.b2c }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { screen.getByRole("button", { name: COPY.firstRun.packs.b2c }).click(); });
    expect(fetchFn.mock.calls.filter(([, i]) => i?.method === "POST").length).toBe(1);
    await act(async () => { release(Response.json({ outcome: "change_requested" }, { status: 202 })); });
    await flush();
  });
});

describe("FirstRunStatus: class saved, run not started (class_set)", () => {
  const classSet = { status: "not_started", code: "class_set" };
  const noClass = { status: "not_started", code: "no_class" };
  const started = { status: "running", steps: {}, startedAt: "2026-11-19T09:00:00.000Z", packRef: "b2b@1" };
  const routes = (gets: unknown[], post: () => Response | Promise<Response>) => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    if (url === "/api/projects/first-run/class" && init?.method === "POST") return post();
    const next = gets.length > 1 ? gets.shift() : gets[0];
    return Response.json(next);
  });
  const press = async (label: string) => { await act(async () => { screen.getByRole("button", { name: label }).click(); }); await flush(); };
  const posts = (fn: ReturnType<typeof routes>) => fn.mock.calls.filter(([u, i]) => u === "/api/projects/first-run/class" && i?.method === "POST");

  it("shows the class_set line and one retry button, no class buttons, and stops polling", async () => {
    const fetchFn = routes([classSet], () => Response.json({}));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    expect(screen.getByText(COPY.firstRun.classSet)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.retryRun })).toBeTruthy();
    expect(screen.queryByText(COPY.firstRun.notStarted)).toBeNull();
    for (const label of Object.values(COPY.firstRun.packs)) expect(screen.queryByRole("button", { name: label })).toBeNull();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("the retry posts {retry: true} with no class, shows the started run and polls again until it is done", async () => {
    const fetchFn = routes([classSet, started, done], () => Response.json({ outcome: "started", view: started }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.retryRun);
    const [post] = posts(fetchFn);
    expect(JSON.parse(String(post![1]!.body))).toEqual({ retry: true });
    expect((post![1]!.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(screen.getByText(COPY.firstRun.running)).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.retryRun })).toBeNull();
    await tick();
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
  });

  it("already: the run started elsewhere, the panel shows it and polls on", async () => {
    const fetchFn = routes([classSet, done], () => Response.json({ outcome: "already", view: started }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.retryRun);
    await tick();
    expect(screen.getByText(COPY.firstRun.done)).toBeTruthy();
  });

  it("a retry that still cannot start keeps the button and shows the retry line, with no polling", async () => {
    const fetchFn = routes([classSet], () => Response.json({ outcome: "no_class", view: classSet }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.retryRun);
    expect(screen.getByText(COPY.firstRun.classRetry)).toBeTruthy();
    expect((screen.getByRole("button", { name: COPY.firstRun.retryRun }) as HTMLButtonElement).disabled).toBe(false);
    const calls = fetchFn.mock.calls.length;
    await tick();
    expect(fetchFn.mock.calls.length).toBe(calls);
  });

  it("a retry that finds no stored class switches to the class buttons", async () => {
    render(<FirstRunStatus fetchFn={routes([classSet], () => Response.json({ outcome: "no_class", view: noClass })) as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.retryRun);
    expect(screen.getByText(COPY.firstRun.noClass)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.packs.b2b })).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.retryRun })).toBeNull();
  });

  it("a refusal shows its fixed line and keeps the button (consent refusals: see consent_required below)", async () => {
    for (const [status, error] of [[409, "onboarding"], [409, "busy"], [409, "daily_limit"]] as const) {
      const { unmount } = render(<FirstRunStatus fetchFn={routes([classSet], () => Response.json({ error }, { status })) as unknown as typeof fetch} />);
      await flush();
      await press(COPY.firstRun.retryRun);
      expect(screen.getByText(COPY.firstRun.classRefusals[error])).toBeTruthy();
      expect((screen.getByRole("button", { name: COPY.firstRun.retryRun }) as HTMLButtonElement).disabled).toBe(false);
      unmount();
    }
  });

  it("an unknown body, an error or a network failure shows the retry line, never the body", async () => {
    for (const post of [
      () => Response.json({ outcome: "started", view: { status: "done", steps: { seed: { state: "done", message: "<img src=x onerror=alert(1)>" } } } }),
      () => Response.json({ error: "<img src=x>" }, { status: 409 }),
      () => Response.json({ error: "x" }, { status: 502 }),
      () => { throw new Error("offline"); },
    ]) {
      const { container, unmount } = render(<FirstRunStatus fetchFn={routes([classSet], post) as unknown as typeof fetch} />);
      await flush();
      await press(COPY.firstRun.retryRun);
      expect(screen.getByText(COPY.firstRun.classRetry)).toBeTruthy();
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("button", { name: COPY.firstRun.retryRun })).toBeTruthy();
      unmount();
    }
  });

  it("the button is disabled while the retry is saving, so one press sends one POST", async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = routes([classSet], () => new Promise<Response>((r) => { release = r; }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.retryRun);
    expect((screen.getByRole("button", { name: COPY.firstRun.retryRun }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { screen.getByRole("button", { name: COPY.firstRun.retryRun }).click(); });
    expect(posts(fetchFn).length).toBe(1);
    await act(async () => { release(Response.json({ outcome: "no_class", view: classSet })); });
    await flush();
  });

  it("a class pick that saves the class but cannot start the run switches to the retry button, so a second pick cannot file a class change", async () => {
    render(<FirstRunStatus fetchFn={routes([noClass], () => Response.json({ outcome: "no_class", view: classSet })) as unknown as typeof fetch} />);
    await flush();
    await press(COPY.firstRun.packs.b2b);
    expect(screen.getByText(COPY.firstRun.classSet)).toBeTruthy();
    expect(screen.getByText(COPY.firstRun.classRetry)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.retryRun })).toBeTruthy();
    for (const label of Object.values(COPY.firstRun.packs)) expect(screen.queryByRole("button", { name: label })).toBeNull();
  });

  it("class_set copy is plain and short, with no placeholder", () => {
    for (const c of [COPY.firstRun.classSet, COPY.firstRun.retryRun]) {
      expect(c).not.toMatch(/PLACEHOLDER/);
      expect(c.length).toBeLessThanOrEqual(80);
    }
  });
});

describe("FirstRunStatus: terms not accepted (consent_required)", () => {
  const consent = { status: "not_started", code: "consent_required" };
  const classSet = { status: "not_started", code: "class_set" };
  // One fake for the panel's fetchFn and the global fetch the consent step (A1) uses.
  const routes = (gets: unknown[], over: { post?: () => Response; consentPost?: () => Response } = {}) => vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    if (url === "/api/consent" && init?.method === "POST") return over.consentPost ? over.consentPost() : Response.json({ accepted: true, version: "2026-11-16" });
    if (url === "/api/consent") return Response.json({ kind: "privacy", version: "2026-11-16", text: "x", accepted: false });
    if (url === "/api/projects/first-run/class") return over.post ? over.post() : Response.json({});
    const next = gets.length > 1 ? gets.shift() : gets[0];
    return Response.json(next);
  });
  const press = async (label: string) => { await act(async () => { screen.getByRole("button", { name: label }).click(); }); await flush(); };
  const mount = (fn: ReturnType<typeof routes>) => { vi.stubGlobal("fetch", fn); return render(<FirstRunStatus fetchFn={fn as unknown as typeof fetch} />); };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows the consent line and a button to the terms, no class or retry buttons, and stops polling", async () => {
    const fetchFn = routes([consent]);
    mount(fetchFn);
    await flush();
    expect(screen.getByText(COPY.firstRun.consentRequired)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.openTerms })).toBeTruthy();
    expect(screen.queryByRole("button", { name: COPY.firstRun.retryRun })).toBeNull();
    for (const label of Object.values(COPY.firstRun.packs)) expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(screen.queryByText(COPY.firstRun.classRefusals.consent_required)).toBeNull();
    await tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("the button opens the existing consent step; accepting posts the current version, then the panel reads the status again", async () => {
    const fetchFn = routes([consent, classSet]);
    mount(fetchFn);
    await flush();
    await press(COPY.firstRun.openTerms);
    expect(screen.getByRole("heading", { name: COPY.consentTitle })).toBeTruthy();
    await press(COPY.consentAccept);
    await flush();
    const accept = fetchFn.mock.calls.find(([u, i]) => u === "/api/consent" && i?.method === "POST");
    expect(JSON.parse(String(accept![1]!.body))).toEqual({ version: "2026-11-16" });
    expect(screen.getByText(COPY.firstRun.classSet)).toBeTruthy();
    expect(screen.getByRole("button", { name: COPY.firstRun.retryRun })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: COPY.consentTitle })).toBeNull();
  });

  it("a consent post that fails keeps the consent step with its error line and does not read the status again", async () => {
    const fetchFn = routes([consent], { consentPost: () => Response.json({ error: "x" }, { status: 502 }) });
    mount(fetchFn);
    await flush();
    await press(COPY.firstRun.openTerms);
    await press(COPY.consentAccept);
    expect(screen.getByText(COPY.consentFailed)).toBeTruthy();
    expect(fetchFn.mock.calls.filter(([u]) => u === "/api/projects/first-run").length).toBe(1);
  });

  it("a retry or a pick refused for consent (403 consent_required or 409 not_allowed) switches to the consent view", async () => {
    for (const [status, error] of [[403, "consent_required"], [409, "not_allowed"]] as const) {
      const { unmount } = mount(routes([classSet], { post: () => Response.json({ error }, { status }) }));
      await flush();
      await press(COPY.firstRun.retryRun);
      expect(screen.getByText(COPY.firstRun.consentRequired)).toBeTruthy();
      expect(screen.getByRole("button", { name: COPY.firstRun.openTerms })).toBeTruthy();
      expect(screen.queryByRole("button", { name: COPY.firstRun.retryRun })).toBeNull();
      unmount();
    }
  });

  it("consent copy is plain and short, with no placeholder", () => {
    for (const c of [COPY.firstRun.consentRequired, COPY.firstRun.openTerms]) {
      expect(c).not.toMatch(/PLACEHOLDER/);
      expect(c.length).toBeLessThanOrEqual(80);
    }
  });
});
