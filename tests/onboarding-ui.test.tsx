import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BriefPanel } from "@/components/onboarding/BriefPanel";
import { ChipRow } from "@/components/onboarding/ChipRow";
import { SiteProgress } from "@/components/onboarding/SiteProgress";
import { ChatThread } from "@/components/onboarding/ChatThread";
import { COPY } from "@/components/onboarding/copy";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { parsePanel, type PanelState } from "@/components/onboarding/types";

const XSS = "<img src=x onerror=alert(1)>";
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

const sse = (chunks: unknown[]) =>
  new Response(new ReadableStream({ start(c) { const enc = new TextEncoder(); for (const ch of chunks) c.enqueue(enc.encode(`data: ${JSON.stringify(ch)}\n\n`)); c.enqueue(enc.encode("data: [DONE]\n\n")); c.close(); } }), {
    headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
  });
const reply = (text: string, data: unknown[] = []) => sse([{ type: "start" }, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" }, ...data, { type: "finish" }]);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("BriefPanel", () => {
  it("shows a status notice when suggestions are unavailable, and none otherwise", () => {
    const { rerender } = render(<BriefPanel panel={panel()} onEdit={async () => true} />);
    expect(screen.queryByText(COPY.suggestionsUnavailable)).toBeNull();
    rerender(<BriefPanel panel={panel({ notice: "suggestions_unavailable" })} onEdit={async () => true} />);
    expect(screen.getByText(COPY.suggestionsUnavailable).getAttribute("role")).toBe("status");
  });
  it("parsePanel keeps only the known notice", () => {
    const base = { fields: [], filled: 0, total: 6, essentialsDone: false, version: 1, finalized: false };
    expect(parsePanel({ ...base, notice: "suggestions_unavailable" })?.notice).toBe("suggestions_unavailable");
    expect(parsePanel({ ...base, notice: "<img src=x>" })?.notice).toBeUndefined();
  });

  it("shows the progress line and one text status label per field", () => {
    render(<BriefPanel panel={panel()} onEdit={async () => true} />);
    expect(screen.getAllByText("3 of 6 filled").length).toBeGreaterThan(0);
    const row = document.querySelector('[data-field="audience"]') as HTMLElement;
    expect(within(row).getByText("Our guess")).toBeTruthy();
    expect(within(row).getByText(/Why: Their site mentions families/)).toBeTruthy();
    expect(within(document.querySelector('[data-field="problem"]') as HTMLElement).getByText("Still open", { selector: "span" })).toBeTruthy();
  });

  it("edits a text line inline, saves with Enter and cancels with Escape", async () => {
    const onEdit = vi.fn(async () => true);
    render(<BriefPanel panel={panel()} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Audience: Busy parents" }));
    const input = screen.getByLabelText("Edit Audience") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Students" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith("audience", "Students"));
    fireEvent.click(screen.getByRole("button", { name: "Edit Product: A habit tracker" }));
    fireEvent.keyDown(screen.getByLabelText("Edit Product"), { key: "Escape" });
    expect(screen.queryByLabelText("Edit Product")).toBeNull();
  });

  it("sends list fields as arrays and keeps the editor open when saving fails", async () => {
    const onEdit = vi.fn(async () => false);
    render(<BriefPanel panel={panel()} onEdit={onEdit} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit Competitors/ }));
    const input = screen.getByLabelText("Edit Competitors");
    fireEvent.change(input, { target: { value: "Acme, Beta" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith("competitors", ["Acme", "Beta"]));
    expect(screen.getByLabelText("Edit Competitors")).toBeTruthy();
  });

  it("renders Brief values and the basis as literal text, never as HTML", () => {
    const p = panel();
    p.fields[0] = { field: "product", status: "observed", value: XSS };
    p.fields[1] = { field: "audience", status: "inferred", value: [XSS, "<script>alert(2)</script>"], basis: XSS };
    const { container } = render(<BriefPanel panel={p} onEdit={async () => true} />);
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain(XSS);
  });

  it("leaves the saved-Brief notice and the first run to the next-step card (B6, O1)", () => {
    const fetchFn = vi.fn();
    vi.stubGlobal("fetch", fetchFn);
    render(<BriefPanel panel={panel({ finalized: true, version: 3 })} onEdit={async () => true} />);
    expect(screen.queryByText(COPY.doneTitle)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it("does not ask for the first run before the Brief is saved", () => {
    const fetchFn = vi.fn();
    vi.stubGlobal("fetch", fetchFn);
    render(<BriefPanel panel={panel()} onEdit={async () => true} />);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("ChatThread", () => {
  it("renders chat text as literal text and is a polite live region", () => {
    const alertSpy = vi.fn();
    vi.stubGlobal("alert", alertSpy);
    const { container } = render(<ChatThread busy={false} messages={[{ id: "1", role: "user", text: XSS }, { id: "2", role: "assistant", text: `ok ${XSS}` }]} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain(XSS);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("log").getAttribute("aria-live")).toBe("polite");
  });
});

describe("chips and checklist stay plain text and carry only known payloads", () => {
  it("renders hostile labels as text and drops chips whose payload is not one the Guide issues", async () => {
    const { parseChips } = await import("@/components/onboarding/types");
    const good = { id: "a", label: XSS, send: { action: "skip" } };
    const kept = parseChips([good, { id: "b", label: "Yes", send: { message: "free text" } }, { id: "c", label: "Yes", send: { continue: true, edit: { field: "product", value: "x" } } }, { id: "d", label: "Yes", send: { edit: { field: "product", value: "x" } } }, { id: "e", label: "Pick", send: { edit: { field: "objective", value: "demand" } } }]);
    expect(kept.map((c) => c.id)).toEqual(["a", "e"]);
    const { container } = render(<><ChipRow chips={kept} disabled={false} onPick={() => {}} /><SiteProgress steps={[{ label: XSS, state: "done" }]} /></>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain(XSS);
  });
  it("C4: keeps a confirm_class chip with a known class, and drops one with any other class or extra key", async () => {
    const { parseChips } = await import("@/components/onboarding/types");
    const kept = parseChips([
      { id: "class-b2b", label: "Businesses", send: { action: "confirm_class", class: "b2b" } },
      { id: "x1", label: "Bad", send: { action: "confirm_class", class: "enterprise" } },
      { id: "x2", label: "Bad", send: { action: "confirm_class" } },
      { id: "x3", label: "Bad", send: { action: "confirm_class", class: "b2c", extra: 1 } },
      { id: "x4", label: "Bad", send: { action: "skip", class: "b2c" } },
    ]);
    expect(kept).toEqual([{ id: "class-b2b", label: "Businesses", send: { action: "confirm_class", class: "b2b" } }]);
  });
  it("ignores a malformed history from /state instead of failing", async () => {
    const { parseHistory } = await import("@/components/onboarding/types");
    expect(parseHistory({ nope: 1 })).toEqual([]);
    expect(parseHistory([null, 3, { role: "system", text: "x" }, { role: "user", text: "ok" }])).toEqual([{ role: "user", text: "ok" }]);
  });
});

describe("OnboardingShell", () => {
  const stateRes = (over: object = {}) => Response.json({ panel: panel(), messages: [], chips: [], ...over });

  it("has one h1, offers Continue while describing and no price text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stateRes({ panel: panel({ essentialsDone: false }) })));
    const { container } = render(<OnboardingShell />);
    expect(container.querySelectorAll("h1").length).toBe(1);
    expect(JSON.stringify(COPY)).not.toMatch(/\$|€|£|per month/);
    await waitFor(() => expect(screen.getAllByText("3 of 6 filled").length).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: COPY.continue })).toBeTruthy();
  });

  it("announces a saved Brief and shows the first run's status in the same notice, in the main column (A3, B6)", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.startsWith("/api/onboarding/state") ? stateRes({ panel: panel({ finalized: true, version: 3 }) }) : Response.json({ status: "running", steps: { seed: { state: "done" } } }));
    vi.stubGlobal("fetch", fetchFn);
    render(<OnboardingShell />);
    const notice = await screen.findByText(/Version 3/);
    const status = notice.closest('[role="status"]') as HTMLElement;
    expect(status.closest("main")).toBeTruthy();
    await waitFor(() => expect(within(status).getByText(COPY.firstRun.running)).toBeTruthy());
    expect((fetchFn.mock.calls as unknown as Array<[string]>).some(([u]) => u === "/api/projects/first-run")).toBe(true);
    expect(screen.queryByRole("button", { name: COPY.continue })).toBeNull();
  });

  it("restores the thread and chips on return", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stateRes({ messages: [{ role: "assistant", text: "Who is it for?" }], chips: [{ id: "c1", label: "Busy parents", send: { action: "skip" } }] })));
    render(<OnboardingShell />);
    expect(await screen.findByText("Who is it for?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Busy parents" })).toBeTruthy();
  });

  it("posts only the message, streams the reply, shows the checklist, panel and chips, and echoes plain text", async () => {
    const turn = vi.fn(async () => reply("Is this right? <b>x</b>", [
      { type: "data-site-progress", data: { steps: [{ label: "Fetching the page", state: "done" }, { label: "Reading what it says", state: "pending" }] }, transient: true },
      { type: "data-brief", data: panel({ filled: 4 }) },
      { type: "data-chips", data: [{ id: "yes", label: "Yes, that's right", send: { action: "confirm_site" } }] },
    ]));
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => { void init; return url.startsWith("/api/onboarding/state") ? stateRes() : turn(); });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "habito.app" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    expect(await screen.findByText(/Is this right\? <b>x<\/b>/)).toBeTruthy();
    expect(container.querySelector("b")).toBeNull();
    await screen.findByRole("button", { name: "Yes, that's right" });
    await waitFor(() => expect(screen.getAllByText("4 of 6 filled").length).toBeGreaterThan(0));
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("/turn"))!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ message: "habito.app" });
  });

  it("sends a chip's own payload and Looks right as {continue:true}", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/state")) return stateRes({ chips: [{ id: "yes", label: "Yes, that's right", send: { action: "confirm_site" } }] });
      bodies.push(JSON.parse(init!.body as string));
      return reply("Saved.");
    }));
    render(<OnboardingShell />);
    fireEvent.click(await screen.findByRole("button", { name: "Yes, that's right" }));
    await screen.findByText("Saved.");
    await waitFor(() => expect((screen.getByRole("button", { name: COPY.confirmButton }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: COPY.confirmButton }));
    await waitFor(() => expect(bodies).toEqual([{ action: "confirm_site" }, { continue: true }]));
  });

  it("shows a calm error with a retry when the Guide cannot answer (502, 409)", async () => {
    for (const status of [502, 409]) {
      cleanup();
      vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/state") ? stateRes() : Response.json({ error: "x" }, { status }))));
      render(<OnboardingShell />);
      fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "hello" } });
      fireEvent.click(screen.getByRole("button", { name: COPY.send }));
      expect((await screen.findByRole("alert")).textContent).toContain(COPY.error);
      expect(screen.getByRole("button", { name: COPY.retry })).toBeTruthy();
    }
  });

  it("says the AI is busy with a retry when no model answered, and clears it on the resend", async () => {
    const bodies: unknown[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/state")) return stateRes();
      bodies.push(JSON.parse(init!.body as string));
      return n++ === 0
        ? reply("The AI is busy right now, so I could not answer that.", [{ type: "data-chips", data: [] }, { type: "data-guide-busy", data: { retry: true } }])
        : reply("Who is it for?");
    }));
    render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "A sleep tracker" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    const notice = await screen.findByText(COPY.aiBusy);
    expect(notice.closest("[role=status]")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull(); // not the broken-turn error
    expect(screen.getAllByText("A sleep tracker")).toHaveLength(1);
    await waitFor(() => expect((screen.getByRole("button", { name: COPY.retry }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: COPY.retry }));
    await screen.findByText("Who is it for?");
    expect(screen.queryByText(COPY.aiBusy)).toBeNull();
    expect(screen.getAllByText("A sleep tracker")).toHaveLength(1); // the resend replaced the busy turn
    expect(bodies).toEqual([{ message: "A sleep tracker" }, { message: "A sleep tracker" }]);
  });

  it("asks for consent on 403 consent_required, posts it, then sends the same turn again (A1)", async () => {
    const turns: unknown[] = [];
    const consents: { method?: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/state")) return stateRes();
      if (url.startsWith("/api/consent")) { consents.push({ method: init?.method, body: JSON.parse(init!.body as string) }); return Response.json({ accepted: true, version: "2026-11-16" }); }
      turns.push(JSON.parse(init!.body as string));
      return turns.length === 1 ? Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 }) : reply("Who is it for?");
    }));
    render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "habito.app" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    const step = await screen.findByRole("region", { name: COPY.consentTitle });
    expect(step.textContent).toContain("[PLACEHOLDER: consent wording, founder to approve]");
    expect(screen.queryByText(COPY.error)).toBeNull();
    fireEvent.click(within(step).getByRole("button", { name: COPY.consentAccept }));
    expect(await screen.findByText("Who is it for?")).toBeTruthy();
    expect(consents).toEqual([{ method: "POST", body: { version: "2026-11-16" } }]);
    expect(turns).toEqual([{ message: "habito.app" }, { message: "habito.app" }]);
    expect(screen.getAllByText("habito.app")).toHaveLength(1);
    expect(screen.queryByRole("region", { name: COPY.consentTitle })).toBeNull();
  });

  it("reads the current terms version when the refusal names none", async () => {
    const posted: unknown[] = [];
    let turns = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/state")) return stateRes();
      if (url.startsWith("/api/consent")) {
        if (init?.method === "POST") { posted.push(JSON.parse(init.body as string)); return Response.json({ accepted: true }); }
        return Response.json({ kind: "privacy", version: "2026-11-16", accepted: false });
      }
      return ++turns === 1 ? Response.json({ error: "consent_required" }, { status: 403 }) : reply("Thanks.");
    }));
    render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    fireEvent.click(within(await screen.findByRole("region", { name: COPY.consentTitle })).getByRole("button", { name: COPY.consentAccept }));
    expect(await screen.findByText("Thanks.")).toBeTruthy();
    expect(posted).toEqual([{ version: "2026-11-16" }]);
  });

  it("keeps the consent step and does not resend the turn when accepting fails", async () => {
    let turns = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/state")) return stateRes();
      if (url.startsWith("/api/consent")) return Response.json({ error: "Not available. Try again." }, { status: 502 });
      turns++;
      return Response.json({ error: "consent_required", version: "2026-11-16" }, { status: 403 });
    }));
    render(<OnboardingShell />);
    fireEvent.change(screen.getByLabelText(COPY.composerLabel), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.send }));
    const step = await screen.findByRole("region", { name: COPY.consentTitle });
    fireEvent.click(within(step).getByRole("button", { name: COPY.consentAccept }));
    expect((await within(step).findByRole("alert")).textContent).toContain(COPY.consentFailed);
    expect(turns).toBe(1);
  });

  it("rolls back a failed inline edit with a message", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/edit") ? new Response("no", { status: 503 }) : stateRes())));
    render(<OnboardingShell />);
    const edit = await screen.findAllByRole("button", { name: "Edit Audience: Busy parents" });
    fireEvent.click(edit[0]);
    const input = screen.getAllByLabelText("Edit Audience")[0];
    fireEvent.change(input, { target: { value: "Students" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText(COPY.saveFailed)).toBeTruthy();
    expect(screen.getAllByLabelText("Edit Audience").length).toBeGreaterThan(0);
  });
});

describe("/onboarding page", () => {
  it("is a 404 unless DEPLOY_ENV is development", async () => {
    const { default: Page } = await import("@/app/onboarding/page");
    vi.stubEnv("DEPLOY_ENV", "production");
    expect(() => Page()).toThrow();
    vi.stubEnv("DEPLOY_ENV", "development");
    expect(() => Page()).not.toThrow();
  });
});
