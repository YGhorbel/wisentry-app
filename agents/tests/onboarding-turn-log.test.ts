// A9 round 3: a failed onboarding turn used to log only {"step":"onboarding.turn","errClass":"Error"}. The line now names the failing
// step, the cause's class and a scrubbed message, and still carries no founder text, emails or URLs. Fakes only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Mastra } from "@mastra/core/mastra";
import { safeErrorMessage } from "../src/brief/log";
import { createOnboardingRoutes } from "../src/onboarding/routes";
import { createOnboardingTurnWorkflow } from "../src/onboarding/workflow";
import type { TurnDeps } from "../src/onboarding/turn";
import { CTX, makeDeps } from "./helpers/onboarding-fakes";

const token = "t".repeat(32);
type Route = { path: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": CTX.userId, "x-wisentry-project": CTX.projectId };
function ctx(body: unknown) {
  const h = new Headers(good);
  const raw = new Request("http://agents/x", { method: "POST", headers: h, body: JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
function turnRoute(deps: TurnDeps) {
  const wf = createOnboardingTurnWorkflow(deps);
  new Mastra({ workflows: { onboardingTurn: wf } });
  return (createOnboardingRoutes(deps, token, wf) as unknown as Route[]).find((r) => r.path === "/onboarding/turn")!;
}
function warnLines() {
  const lines: Record<string, unknown>[] = [];
  vi.spyOn(console, "warn").mockImplementation((s: unknown) => { try { lines.push(JSON.parse(String(s))); } catch { /* not ours */ } });
  return lines;
}
afterEach(() => vi.restoreAllMocks());

describe("safeErrorMessage", () => {
  it("keeps the shape of the error and drops emails, URLs, quoted text and long runs", () => {
    const m = safeErrorMessage(new Error(`Invalid input for "We sell to ana@example.com" at https://shop.example/x?id=9 'secret' \`also\` 1234567890123`));
    expect(m).toContain("Invalid input for");
    expect(m).not.toMatch(/ana@|example\.com|shop\.example|We sell|secret|also|1234567890123/);
  });
  it("is capped and never throws on odd input", () => {
    expect(safeErrorMessage(new Error("x".repeat(1000)))!.length).toBeLessThanOrEqual(160);
    expect(safeErrorMessage("plain string")).toBeUndefined();
    expect(safeErrorMessage(null)).toBeUndefined();
    expect(safeErrorMessage(new Error(""))).toBeUndefined();
  });
});

describe("onboarding.turn failure log", () => {
  it("names the failing step and the cause, without the founder's text or email", async () => {
    const { deps } = makeDeps();
    const message = "Write to ana@example.com about our sleep app";
    deps.transcript = { ...deps.transcript, recent: async () => { throw new TypeError(`Cannot read properties of undefined (reading 'parts') for "${message}"`); } };
    const lines = warnLines();
    const body = await (await turnRoute(deps).handler(ctx({ message }))).text();
    expect(body).toContain("The Guide could not finish that turn. Try again.");
    const line = lines.find((l) => l.step === "onboarding.turn");
    expect(line).toMatchObject({ errClass: "TurnFailedError", code: "failed:prepare", causeClass: "TypeError" });
    expect(String(line!.msg)).toContain("Cannot read properties of undefined");
    expect(JSON.stringify(lines)).not.toMatch(/ana@|example\.com|sleep app/);
  });
});
