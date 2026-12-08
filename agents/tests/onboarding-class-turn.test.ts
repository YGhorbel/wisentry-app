// C4 of ADR #179: the Guide proposes a business class (Q14), the founder confirms it from chips, and onboarding cannot finalize
// until it is confirmed. Fakes only: no model, no network.
import { describe, expect, it } from "vitest";
import { chipsFor } from "../src/onboarding/chips";
import { templateReply } from "../src/onboarding/fallback";
import { plan, recordPlan } from "../src/onboarding/planner";
import { CLASS_CHOICES, newRecord, TurnInputSchema } from "../src/onboarding/schema";
import { loadState, runTurn } from "../src/onboarding/turn";
import { memoryProjectStore } from "../src/projects/store";
import { BUSINESS_CLASSES, CLASS_PACKS } from "../src/registry/classes";
import { CTX, classlessProject, makeDeps, siteBrief } from "./helpers/onboarding-fakes";

const objective = { status: "confirmed" as const, value: "demand" };
const ready = () => ({ ...siteBrief(), objective });

describe("confirm_class input", () => {
  it("lists the same classes as the packs", () => {
    expect([...CLASS_CHOICES]).toEqual([...BUSINESS_CLASSES]);
  });
  it("names one known class and nothing else", () => {
    for (const c of ["b2c", "b2b", "b2b2c"]) expect(TurnInputSchema.safeParse({ action: "confirm_class", class: c }).success).toBe(true);
    expect(TurnInputSchema.safeParse({ action: "confirm_class" }).success).toBe(false);
    expect(TurnInputSchema.safeParse({ action: "confirm_class", class: "enterprise" }).success).toBe(false);
    expect(TurnInputSchema.safeParse({ action: "confirm_class", class: "b2b", projectId: "x" }).success).toBe(false);
    expect(TurnInputSchema.safeParse({ action: "skip", class: "b2b" }).success).toBe(false);
  });
});

describe("planner", () => {
  const rec = newRecord("p1", "onb_p1");
  it("asks for the class once the essentials are in, and only once", () => {
    const p = plan({ brief: ready(), record: { ...rec, siteRead: true, siteConfirmAsked: true }, intent: "answer", hasPatch: true, classPending: true });
    expect(p).toEqual({ action: "confirmClass", template: true });
    const after = recordPlan({ ...rec, siteRead: true, siteConfirmAsked: true }, p);
    expect(after.classConfirmAsked).toBe(true);
    expect(plan({ brief: ready(), record: after, intent: "answer", hasPatch: true, classPending: true }).action).not.toBe("confirmClass");
  });
  it("never asks while an essential is missing, or when the class is already set", () => {
    expect(plan({ brief: siteBrief(), record: { ...rec, siteRead: true, siteConfirmAsked: true }, intent: "answer", hasPatch: false, classPending: true })).toMatchObject({ action: "ask", field: "objective" });
    expect(plan({ brief: ready(), record: { ...rec, siteRead: true, siteConfirmAsked: true }, intent: "answer", hasPatch: true }).action).not.toBe("confirmClass");
  });
  it("gates every finalize while the class is pending, including continue", () => {
    expect(plan({ brief: ready(), record: { ...rec, linkAsked: true, classConfirmAsked: true }, intent: "continue", hasPatch: false, classPending: true })).toEqual({ action: "confirmClass", template: true, gate: true });
    expect(plan({ brief: ready(), record: { ...rec, linkAsked: true }, intent: "continue", hasPatch: false })).toEqual({ action: "finalize" });
  });
});

describe("chips and wording", () => {
  it("offers all three classes, the proposal first, each sending a valid confirm_class turn", () => {
    const c = chipsFor({ action: "confirmClass" }, siteBrief()); // "busy parents": consumers
    expect(c.map((x) => x.send)).toEqual([{ action: "confirm_class", class: "b2c" }, { action: "confirm_class", class: "b2b" }, { action: "confirm_class", class: "b2b2c" }]);
    expect(c.map((x) => x.id)).toEqual(["class-b2c", "class-b2b", "class-b2b2c"]);
    for (const x of c) expect(TurnInputSchema.safeParse(x.send).success).toBe(true);
  });
  it("the template names the proposal in plain words, and asks plainly when there is none", () => {
    expect(templateReply({ action: "confirmClass" }, siteBrief())).toMatch(/consumers/i);
    expect(templateReply({ action: "confirmClass" }, { ...siteBrief(), audience: { status: "missing" }, oneLiner: { status: "missing" }, product: { status: "confirmed", value: "Something new" } })).toMatch(/who/i);
  });
});

describe("the turn", () => {
  it("continue cannot finalize a classless project: it asks for the class, and the confirm then finalizes", async () => {
    const projects = await classlessProject();
    const { deps, calls } = makeDeps({ projects });
    expect((await runTurn(deps, CTX, { continue: true })).plan.action).toBe("askLink");
    const before = calls.respond;
    const gated = await runTurn(deps, CTX, { continue: true });
    expect(gated.finalized).toBe(false);
    expect(gated.plan.action).toBe("confirmClass");
    expect(gated.chips.map((c) => c.id)).toEqual(["class-b2c", "class-b2b", "class-b2b2c"]);
    expect(gated.reply).toMatch(/before I save your Brief/);
    expect(calls.respond).toBe(before); // template wording, no model call
    const fin = await runTurn(deps, CTX, { action: "confirm_class", class: "b2b" });
    expect(fin.finalized).toBe(true);
    expect(await projects.businessClass(CTX.projectId)).toBe("b2b");
    const ev = await projects.classEvents(CTX.projectId);
    expect(ev).toEqual([{ from: null, to: "b2b", source: "founder_confirmed", packVersion: CLASS_PACKS.b2b.version, at: new Date(Date.UTC(2026, 10, 19, 9)) }]);
  });

  it("the Guide proposes the class after the essentials, and confirming it carries on with the questions", async () => {
    const projects = await classlessProject();
    const { deps } = makeDeps({ projects });
    expect((await runTurn(deps, CTX, { message: "habito.app" })).plan.action).toBe("confirmSite");
    expect((await runTurn(deps, CTX, { action: "confirm_site" })).plan).toMatchObject({ action: "ask", field: "objective" });
    const ask = await runTurn(deps, CTX, { edit: { field: "objective", value: "demand" } });
    expect(ask.plan.action).toBe("confirmClass");
    expect(ask.chips[0].send).toEqual({ action: "confirm_class", class: "b2c" });
    const next = await runTurn(deps, CTX, { action: "confirm_class", class: "b2c" });
    expect(next.finalized).toBe(false);
    expect(next.plan.action).not.toBe("confirmClass");
    expect(await projects.businessClass(CTX.projectId)).toBe("b2c");
    expect(await deps.transcript.recent("onb_dev-project", CTX.userId, 2)).toContainEqual({ role: "user", text: "Consumers (B2C)" });
    expect((await runTurn(deps, CTX, { continue: true })).finalized).toBe(true); // confirmed: nothing gates the finish
  });

  it("a class already set is never asked for and never changed by a stray confirm", async () => {
    const projects = await classlessProject();
    await projects.setClass(CTX.projectId, "b2b2c", new Date(0));
    const { deps } = makeDeps({ projects });
    await runTurn(deps, CTX, { action: "confirm_class", class: "b2c" });
    expect(await projects.businessClass(CTX.projectId)).toBe("b2b2c");
    expect(await projects.classEvents(CTX.projectId)).toHaveLength(1);
    expect((await runTurn(deps, CTX, { continue: true })).plan.action).toBe("askLink");
    expect((await runTurn(deps, CTX, { continue: true })).finalized).toBe(true);
  });

  it("an unknown project stays gated rather than finishing without a class", async () => {
    const { deps } = makeDeps({ projects: memoryProjectStore() });
    await runTurn(deps, CTX, { continue: true });
    await runTurn(deps, CTX, { continue: true });
    const r = await runTurn(deps, CTX, { action: "confirm_class", class: "b2c" });
    expect(r.finalized).toBe(false);
    expect(r.plan.action).toBe("confirmClass");
  });

  it("a returning founder gets the class chips back while the class is open, and none once it is set", async () => {
    const projects = await classlessProject();
    const { deps } = makeDeps({ projects });
    await runTurn(deps, CTX, { continue: true });
    await runTurn(deps, CTX, { continue: true });
    expect((await loadState(deps, CTX)).chips.map((c) => c.id)).toEqual(["class-b2c", "class-b2b", "class-b2b2c"]);
    await projects.setClass(CTX.projectId, "b2b", new Date(0));
    expect((await loadState(deps, CTX)).chips).toEqual([]);
  });
});
