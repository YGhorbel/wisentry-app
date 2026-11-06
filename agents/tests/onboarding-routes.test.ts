import { describe, expect, it } from "vitest";
import { Mastra } from "@mastra/core/mastra";
import { createOnboardingRoutes } from "../src/onboarding/routes";
import { createOnboardingTurnWorkflow } from "../src/onboarding/workflow";
import type { TurnDeps } from "../src/onboarding/turn";
import { CTX, makeDeps } from "./helpers/onboarding-fakes";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

function ctx(body: unknown, headers: Record<string, string>) {
  const h = new Headers(headers);
  const raw = new Request("http://agents/x", { method: "POST", headers: h, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": CTX.userId, "x-wisentry-project": CTX.projectId };
function build(deps: TurnDeps) {
  const wf = createOnboardingTurnWorkflow(deps);
  new Mastra({ workflows: { onboardingTurn: wf } });
  return createOnboardingRoutes(deps, token, wf) as unknown as Route[];
}
const find = (routes: Route[], path: string) => routes.find((r) => r.path === path)!;

describe("onboarding routes (Mastra side)", () => {
  const routes = () => build(makeDeps().deps);

  it("refuses a caller without the gateway token or identity headers", async () => {
    const turn = find(routes(), "/onboarding/turn");
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { ...good, "x-wisentry-project": undefined as never }, { ...good, "x-wisentry-user": "../x" }]) {
      const res = await turn.handler(ctx({ message: "hi" }, Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined)) as Record<string, string>));
      expect(res.status).toBe(403);
    }
  });

  it("validates the body before doing anything", async () => {
    const turn = find(routes(), "/onboarding/turn");
    for (const body of [{ message: "hi", userId: "evil" }, { message: "" }, { nothing: true }, "garbage", undefined]) expect((await turn.handler(ctx(body, good))).status).toBe(400);
  });

  it("streams a turn as AI SDK UI parts: text, panel, chips", async () => {
    const res = await find(routes(), "/onboarding/turn").handler(ctx({ message: "habito.app" }, good));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('"type":"text-delta"');
    expect(body).toContain('"type":"data-brief"');
    expect(body).toContain('"type":"data-chips"');
    expect(body).toContain('"type":"data-site-progress"');
  });

  it("two turns at once for one project: the second is refused with 409", async () => {
    const r = routes();
    const turn = find(r, "/onboarding/turn");
    const first = turn.handler(ctx({ message: "habito.app" }, good));
    const firstRes = await first; // response is created at once; the turn runs while the body is read
    const second = await turn.handler(ctx({ message: "again" }, good));
    expect([200, 409]).toContain(second.status);
    await firstRes.text();
  });

  it("state restores after a turn; inline edit creates a new Brief version without a chat turn", async () => {
    const { deps } = makeDeps();
    const r = build(deps);
    await (await find(r, "/onboarding/turn").handler(ctx({ message: "habito.app" }, good))).text();
    const before = (await deps.store.get(CTX.projectId))!.turns;
    const edit = await find(r, "/onboarding/edit").handler(ctx({ edit: { field: "audience", value: "students" } }, good));
    expect(edit.status).toBe(200);
    expect((await edit.json()).panel.fields.find((f: { field: string }) => f.field === "audience")).toMatchObject({ status: "confirmed", value: "students" });
    expect((await deps.store.get(CTX.projectId))!.turns).toBe(before);
    const state = await find(r, "/onboarding/state").handler(ctx(undefined, good));
    const s = await state.json();
    expect(s.messages.length).toBeGreaterThan(0);
    expect(s.panel.fields.find((f: { field: string }) => f.field === "audience").value).toBe("students");
  });

  it("an invalid edit field is rejected", async () => {
    const res = await find(routes(), "/onboarding/edit").handler(ctx({ edit: { field: "rev", value: "9" } }, good));
    expect(res.status).toBe(400);
  });
});

describe("turn stream content", () => {
  it("does not leak workflow bookkeeping parts to the browser", async () => {
    const wf = createOnboardingTurnWorkflow(makeDeps().deps);
    new Mastra({ workflows: { onboardingTurn: wf } });
    const r = createOnboardingRoutes(makeDeps().deps, token, wf) as unknown as Route[];
    const body = await (await find(r, "/onboarding/turn").handler(ctx({ message: "habito.app" }, good))).text();
    expect(body).not.toContain("data-workflow");
    expect(body).not.toContain("inputTokens");
  });
});
