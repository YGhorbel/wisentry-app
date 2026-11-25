import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPY } from "@/components/onboarding/copy";
import { FirstRunStatus } from "@/components/onboarding/FirstRunStatus";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { ONBOARDING_STEPS, StepBar, stepState } from "@/components/onboarding/StepBar";
import type { PanelState } from "@/components/onboarding/types";

// B6 of the app redesign (issue #246, findings O1 to O5): the onboarding frame, its step bar, the next step in the main column,
// the Brief summary bar on phones, one primary button per state and the consent step shown once.
const panel = (over: Partial<PanelState> = {}): PanelState => ({
  fields: [
    { field: "product", status: "confirmed", value: "A habit tracker" },
    { field: "audience", status: "inferred", value: "Busy parents", basis: "Their site mentions families" },
    { field: "problem", status: "missing" },
    { field: "objective", status: "observed", value: "audience discovery" },
    { field: "competitors", status: "missing" },
    { field: "countries", status: "missing" },
  ],
  filled: 3, total: 6, essentialsDone: true, version: 2, finalized: false, ...over,
});

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
const api = (state: object, more: Route = () => Response.json({ error: "x" }, { status: 500 })) =>
  vi.fn(async (url: string, init?: RequestInit) => (url.startsWith("/api/onboarding/state") ? Response.json({ messages: [], chips: [], ...state }) : more(url, init)));

/** The primary-styled buttons and links on the page: the default shadcn variant carries `bg-primary`. */
const primaries = () =>
  [...document.querySelectorAll<HTMLElement>("button, a")].filter((e) => e.className.split(/\s+/).includes("bg-primary")).map((e) => e.textContent?.trim());

beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("StepBar", () => {
  it("is an ordered list of text steps with aria-current on the current one", () => {
    render(<StepBar current="confirm" done={["describe"]} />);
    const nav = screen.getByRole("navigation", { name: "Setup progress" });
    const items = within(nav).getAllByRole("listitem");
    expect(items).toHaveLength(ONBOARDING_STEPS.length);
    const current = items.filter((li) => li.getAttribute("aria-current") === "step");
    expect(current).toHaveLength(1);
    expect(current[0]!.textContent).toContain("Step 2 of 4");
    expect(current[0]!.textContent).toContain("Confirm your Brief");
    expect(items[0]!.textContent).toContain("(done)");
    expect(items[2]!.textContent).not.toContain("(done)");
  });

  it("works out the current step from the page state", () => {
    const base = { consentPending: false, finalized: false, essentialsDone: false, hasReply: false, runView: null };
    expect(stepState(base).current).toBe("describe");
    expect(stepState({ ...base, essentialsDone: true }).current).toBe("confirm");
    expect(stepState({ ...base, consentPending: true }).current).toBe("consent");
    expect(stepState({ ...base, finalized: true, essentialsDone: true, hasReply: true }).current).toBe("run");
    expect(stepState({ ...base, finalized: true, runView: { status: "not_started", code: "consent_required" } }).current).toBe("consent");
    const done = stepState({ ...base, finalized: true, essentialsDone: true, hasReply: true, runView: { status: "done" } }).done;
    expect(done).toEqual(["describe", "confirm", "consent", "run"]);
  });
});

describe("OnboardingFrame", () => {
  it("has one h1 inside main, the logo linked home, the step bar and Save and exit to /studio", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ essentialsDone: false }) }));
    const { container } = render(<OnboardingShell />);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("main#main h1")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Wisentry home" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: COPY.saveExit }).getAttribute("href")).toBe("/studio");
    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe("#main");
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain(COPY.steps.describe);
    await waitFor(() => expect(screen.getByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) })).toBeTruthy());
  });

  it("never pairs sr-only with not-sr-only: the unlayered .sr-only in globals.css wins over a layered not-sr-only", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ essentialsDone: false }) }));
    const { container } = render(<OnboardingShell />);
    await screen.findByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) });
    expect(container.querySelectorAll('[class*="not-sr-only"]')).toHaveLength(0);
    // Steps other than the current one are hidden below lg only, and the skip link is hidden only while not focused.
    const others = [...container.querySelectorAll('nav[aria-label="Setup progress"] li:not([aria-current])')];
    expect(others).toHaveLength(ONBOARDING_STEPS.length - 1);
    for (const li of others) expect(li.className.split(/\s+/)).toContain("max-lg:sr-only");
    expect(screen.getByRole("link", { name: "Skip to content" }).className.split(/\s+/)).toContain("not-focus:sr-only");
  });

  it("the Brief summary bar shows the count and opens the Brief sheet", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ essentialsDone: false }) }));
    render(<OnboardingShell />);
    const bar = await screen.findByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) });
    fireEvent.click(bar);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("3 of 6 filled")).toBeTruthy();
  });

  it("renders the next step in the main column, outside the Brief aside and the sheet (O1)", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ finalized: true, version: 3 }) }, (url) =>
      url === "/api/projects/first-run" ? Response.json({ status: "running", steps: { seed: { state: "done" } } }) : Response.json({}, { status: 500 })));
    render(<OnboardingShell />);
    const title = await screen.findByRole("heading", { name: COPY.doneTitle });
    expect(title.closest("main")).toBeTruthy();
    expect(title.closest("aside")).toBeNull();
    expect(await screen.findByText(COPY.firstRun.running)).toBeTruthy();
    // The link follows the run view, which reaches the shell one render after the status text.
    expect((await screen.findByRole("link", { name: COPY.sampleBoard })).getAttribute("href")).toBe("/dashboard");
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain(COPY.steps.run);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByText(COPY.doneTitle)).toBeNull();
    expect(within(sheet).queryByText(COPY.firstRun.running)).toBeNull();
    expect(screen.getAllByText(COPY.doneTitle)).toHaveLength(1);
    expect(screen.getAllByText(COPY.firstRun.running)).toHaveLength(1);
  });

  it("shows the consent step once, even with the Brief sheet open (O4)", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ finalized: true }) }, (url) =>
      url === "/api/projects/first-run" ? Response.json({ status: "not_started", code: "consent_required" }) : Response.json({}, { status: 500 })));
    render(<OnboardingShell />);
    fireEvent.click(await screen.findByRole("button", { name: COPY.firstRun.openTerms }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) }));
    await screen.findByRole("dialog");
    // The open sheet is modal, so the page behind it is hidden from the tree: count hidden matches too.
    expect(screen.getAllByRole("region", { name: COPY.consentTitle, hidden: true })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: COPY.consentAccept, hidden: true })).toHaveLength(1);
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain(COPY.steps.consent);
  });
});

describe("one primary button per state (O2)", () => {
  it("describe: Send", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ essentialsDone: false }) }));
    render(<OnboardingShell />);
    await screen.findByRole("button", { name: new RegExp(COPY.briefSummary(3, 6)) });
    expect(primaries()).toEqual([COPY.send]);
  });

  it("confirm: Looks right, and it sends {continue:true}", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", api({ panel: panel() }, (_url, init) => { bodies.push(JSON.parse(init!.body as string)); return Response.json({ error: "x" }, { status: 502 }); }));
    render(<OnboardingShell />);
    const confirm = await screen.findByRole("button", { name: COPY.confirmButton });
    expect(primaries()).toEqual([COPY.confirmButton]);
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain(COPY.steps.confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(bodies).toEqual([{ continue: true }]));
  });

  it("consent: I agree", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ essentialsDone: false }) }, () => Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 })));
    render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "habito.app" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    await screen.findByRole("region", { name: COPY.consentTitle });
    expect(primaries()).toEqual([COPY.consentAccept]);
  });

  it("run in progress: Look around the sample board", async () => {
    vi.stubGlobal("fetch", api({ panel: panel({ finalized: true }) }, (url) =>
      url === "/api/projects/first-run" ? Response.json({ status: "running", steps: { seed: { state: "done" } } }) : Response.json({}, { status: 500 })));
    render(<OnboardingShell />);
    // data-slot="button": the global link colour skips only that, so the primary link keeps its white text.
    // The link needs two fetches and four renders (state, card, run status, then the run view back in the shell), with no
    // timer: about 55 ms alone, but a loaded full run can pass findBy's 1 s default, so this one waits up to 5 s.
    expect((await screen.findByRole("link", { name: COPY.sampleBoard }, { timeout: 5_000 })).getAttribute("data-slot")).toBe("button");
    expect(primaries()).toEqual([COPY.sampleBoard]);
  });

  it("done: Open my board", async () => {
    const done = { status: "done", steps: { seed: { state: "done" }, crawl: { state: "skipped", code: "no_site" }, gsc: { state: "skipped", code: "not_connected" } } };
    vi.stubGlobal("fetch", api({ panel: panel({ finalized: true }) }, (url) => (url === "/api/projects/first-run" ? Response.json(done) : Response.json({}, { status: 500 }))));
    render(<OnboardingShell />);
    const board = await screen.findByRole("link", { name: COPY.firstRun.board });
    expect(board.getAttribute("href")).toBe("/dashboard");
    expect(board.getAttribute("data-slot")).toBe("button");
    expect(primaries()).toEqual([COPY.firstRun.board]);
    expect(screen.queryByRole("link", { name: COPY.sampleBoard })).toBeNull();
  });
});

describe("class change copy (O5)", () => {
  it("links to the inbox at /studio/inbox", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url === "/api/projects/first-run" ? Response.json({ status: "not_started", code: "no_class" }) : Response.json({ outcome: "change_requested" }, { status: 202 }));
    render(<FirstRunStatus fetchFn={fetchFn as unknown as typeof fetch} />);
    const pick = await screen.findByRole("button", { name: COPY.firstRun.packs.b2b });
    await act(async () => { fireEvent.click(pick); });
    expect(await screen.findByText(COPY.firstRun.classChangeRequested)).toBeTruthy();
    expect(COPY.firstRun.classChangeRequested).not.toMatch(/PLACEHOLDER/);
    expect(screen.getByRole("link", { name: COPY.firstRun.inbox }).getAttribute("href")).toBe("/studio/inbox");
  });
});
