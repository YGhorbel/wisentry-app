// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/server/db/memory-store";
import { RATE_LIMIT, createWarmUp, joinWaitlist, type JoinDeps } from "@/server/waitlist/service";

const IDEA_TEXT = "An app that plans weekly meals around a budget";
const valid = {
  email: "maker@example.com", mode: "idea", url: "", idea: IDEA_TEXT, audience: "Busy parents",
  country: "Tunisia", model: "Subscription", stage: "", turnstileToken: "tok", company: "",
};
const ctx = { ip: "203.0.113.9" };

function setup(over: Partial<JoinDeps> = {}) {
  const store = createMemoryStore();
  let clock = new Date("2026-11-02T10:00:00Z").getTime();
  const deps = {
    store,
    verifyTurnstile: vi.fn(async () => true),
    sendWelcome: vi.fn(async () => {}),
    notifyTeam: vi.fn(async () => {}),
    defer: (task: () => Promise<void>) => { pending.push(task()); },
    ipHash: (ip: string | null) => `h:${ip}`,
    now: () => new Date(clock),
    log: vi.fn(),
    ...over,
  } satisfies JoinDeps;
  const pending: Promise<void>[] = [];
  const flush = () => Promise.all(pending);
  const tick = (ms: number) => { clock += ms; };
  return { deps, store, flush, tick };
}

describe("joinWaitlist", () => {
  it("saves a valid signup, sends the welcome once and pings the team", async () => {
    const { deps, store, flush } = setup();
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: true });
    await flush();
    expect(store.dump()).toHaveLength(1);
    expect(deps.sendWelcome).toHaveBeenCalledTimes(1);
    expect(deps.notifyTeam).toHaveBeenCalledWith(expect.objectContaining({ email: "maker@example.com" }), { inserted: true });
    expect(store.dump()[0].welcomeSentAt).toBeInstanceOf(Date);
    expect(store.dump()[0].teamNotifiedAt).toBeInstanceOf(Date);
  });

  it("pretends success for a filled honeypot but stores and sends nothing", async () => {
    const { deps, store, flush } = setup();
    expect(await joinWaitlist({ ...valid, company: "Acme" }, ctx, deps)).toEqual({ ok: true });
    await flush();
    expect(store.dump()).toHaveLength(0);
    expect(deps.verifyTurnstile).not.toHaveBeenCalled();
    expect(deps.sendWelcome).not.toHaveBeenCalled();
    expect(deps.notifyTeam).not.toHaveBeenCalled();
  });

  it("rejects a failed Turnstile check without saving", async () => {
    const { deps, store } = setup({ verifyTurnstile: vi.fn(async () => false) });
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: false, reason: "verify" });
    expect(store.dump()).toHaveLength(0);
  });

  it("rate-limits the 6th submit in 10 minutes, then allows one after the window", async () => {
    const { deps, tick } = setup();
    for (let i = 0; i < RATE_LIMIT.max; i++) {
      expect(await joinWaitlist({ ...valid, email: `u${i}@example.com` }, ctx, deps)).toEqual({ ok: true });
    }
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: false, reason: "rate_limited" });
    expect(await joinWaitlist(valid, { ip: "198.51.100.7" }, deps)).toEqual({ ok: true });
    tick(RATE_LIMIT.windowMs + 1);
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: true });
  });

  it("rejects malformed payloads with field errors, saving nothing and recording no attempt", async () => {
    const { deps, store } = setup();
    const spy = vi.spyOn(store, "recordAttempt");
    for (const bad of [{ ...valid, mode: "admin" }, { ...valid, idea: "x".repeat(50_000) }, null]) {
      const r = await joinWaitlist(bad, ctx, deps);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.reason).toBe("invalid");
      expect(!r.ok && r.fieldErrors).toBeTruthy();
    }
    expect(store.dump()).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("treats differently-cased emails as one signup with one welcome", async () => {
    const { deps, store, flush } = setup();
    await joinWaitlist({ ...valid, email: " Maker@Example.com " }, ctx, deps);
    await flush();
    await joinWaitlist(valid, ctx, deps);
    await flush();
    expect(store.dump()).toHaveLength(1);
    expect(deps.sendWelcome).toHaveBeenCalledTimes(1);
    expect(deps.notifyTeam).toHaveBeenNthCalledWith(1, expect.anything(), { inserted: true });
    expect(deps.notifyTeam).toHaveBeenNthCalledWith(2, expect.anything(), { inserted: false });
  });

  it("sends one welcome when two submits race before the first email finishes", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { deps, flush } = setup({ sendWelcome: vi.fn(async () => { await gate; }) });
    await joinWaitlist(valid, ctx, deps);
    await joinWaitlist(valid, ctx, deps);
    release();
    await flush();
    expect(deps.sendWelcome).toHaveBeenCalledTimes(1);
  });

  it("lets a later submit retry the welcome after a failed send", async () => {
    const sendWelcome = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("ses down")).mockResolvedValue();
    const { deps, store, flush } = setup({ sendWelcome });
    await joinWaitlist(valid, ctx, deps);
    await flush();
    await joinWaitlist(valid, ctx, deps);
    await flush();
    expect(sendWelcome).toHaveBeenCalledTimes(2);
    expect(store.dump()[0].welcomeSentAt).toBeInstanceOf(Date);
  });

  it("still succeeds when the welcome email fails, leaving welcome_sent_at empty", async () => {
    const { deps, store, flush } = setup({ sendWelcome: vi.fn(async () => { throw new Error("ses down"); }) });
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: true });
    await flush();
    expect(store.dump()[0].welcomeSentAt).toBeNull();
    expect(deps.log).toHaveBeenCalledWith("waitlist.welcome_failed", expect.anything());
  });

  it("still succeeds when the Slack ping fails", async () => {
    const { deps, flush } = setup({ notifyTeam: vi.fn(async () => { throw new Error("slack down"); }) });
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: true });
    await flush();
    expect(deps.log).toHaveBeenCalledWith("waitlist.notify_failed", expect.anything());
  });

  it("fails and sends nothing when the database write fails", async () => {
    const { deps, store, flush } = setup();
    vi.spyOn(store, "upsertSignup").mockRejectedValue(new Error("db down"));
    expect(await joinWaitlist(valid, ctx, deps)).toEqual({ ok: false, reason: "error" });
    await flush();
    expect(deps.sendWelcome).not.toHaveBeenCalled();
    expect(deps.notifyTeam).not.toHaveBeenCalled();
  });

  it("never logs the email or idea text", async () => {
    const { deps, store, flush } = setup({
      sendWelcome: vi.fn(async () => { throw new Error("x"); }),
      notifyTeam: vi.fn(async () => { throw new Error("y"); }),
    });
    await joinWaitlist(valid, ctx, deps);
    await flush();
    vi.spyOn(store, "upsertSignup").mockRejectedValue(new Error("db"));
    await joinWaitlist(valid, ctx, deps);
    const logged = JSON.stringify((deps.log as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain("maker@example.com");
    expect(logged).not.toContain(IDEA_TEXT);
  });
});

describe("joinWaitlist logging", () => {
  const logged = (deps: JoinDeps) => (deps.log as ReturnType<typeof vi.fn>).mock.calls as [string, Record<string, unknown>?][];

  it("logs a failed bot check, saying whether a token was sent", async () => {
    const { deps } = setup({ verifyTurnstile: vi.fn(async () => false) });
    await joinWaitlist(valid, ctx, deps);
    await joinWaitlist({ ...valid, turnstileToken: "" }, ctx, deps);
    expect(logged(deps)).toEqual([
      ["waitlist.verify_failed", { hadToken: true }],
      ["waitlist.verify_failed", { hadToken: false }],
    ]);
  });

  it("logs a rate-limited visitor with a short hashed key, never the raw IP", async () => {
    const { deps } = setup({ ipHash: () => "a1b2c3d4e5f60718" });
    for (let i = 0; i < RATE_LIMIT.max; i++) await joinWaitlist({ ...valid, email: `u${i}@example.com` }, ctx, deps);
    await joinWaitlist(valid, ctx, deps);
    expect(logged(deps).filter(([e]) => e === "waitlist.rate_limited")).toEqual([["waitlist.rate_limited", { ipKey: "a1b2c3d4" }]]);
    expect(JSON.stringify(logged(deps))).not.toContain(ctx.ip);
  });

  it("logs invalid submissions with field names only", async () => {
    const { deps } = setup();
    await joinWaitlist({ ...valid, email: "not-an-email" }, ctx, deps);
    expect(logged(deps)).toEqual([["waitlist.invalid", { fields: ["email"] }]]);
  });

  it("logs each saved signup without personal data", async () => {
    const { deps, flush } = setup();
    await joinWaitlist(valid, ctx, deps);
    await flush();
    const saved = logged(deps).find(([e]) => e === "waitlist.saved");
    expect(saved?.[1]).toEqual({ id: expect.any(String), inserted: true });
  });

  it("never puts the email, idea text or audience in any of the new events", async () => {
    const { deps, flush } = setup({ verifyTurnstile: vi.fn(async () => false) });
    await joinWaitlist(valid, ctx, deps);
    await joinWaitlist({ ...valid, email: "bad" }, ctx, deps);
    await flush();
    const text = JSON.stringify(logged(deps));
    for (const secret of ["maker@example.com", IDEA_TEXT, "Busy parents", "tok"]) expect(text).not.toContain(secret);
  });
});

describe("createWarmUp", () => {
  it("wakes the database, but at most once a minute", async () => {
    const { deps, store, tick } = setup();
    const spy = vi.spyOn(store, "warmUp");
    const warm = createWarmUp(deps);
    await warm();
    await warm();
    expect(spy).toHaveBeenCalledTimes(1);
    tick(60_001);
    await warm();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("never throws when the database is unreachable, and logs only the error name", async () => {
    const { deps, store } = setup();
    vi.spyOn(store, "warmUp").mockRejectedValue(Object.assign(new Error("secret detail"), { name: "BadThing" }));
    await expect(createWarmUp(deps)()).resolves.toBeUndefined();
    expect(deps.log).toHaveBeenCalledWith("waitlist.warmup_failed", { error: "BadThing" });
    expect(JSON.stringify((deps.log as ReturnType<typeof vi.fn>).mock.calls)).not.toContain("secret detail");
  });

  it("lets a failed warm-up be retried straight away", async () => {
    const { deps, store } = setup();
    const spy = vi.spyOn(store, "warmUp").mockRejectedValueOnce(new Error("x")).mockResolvedValue();
    const warm = createWarmUp(deps);
    await warm();
    await warm();
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
