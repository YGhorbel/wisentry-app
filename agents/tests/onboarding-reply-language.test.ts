import { describe, expect, it } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import type { RespondHandle } from "../src/onboarding/agents";
import { replyLanguage, respondContext } from "../src/onboarding/prompts";
import { runTurn } from "../src/onboarding/turn";
import { CTX, makeDeps } from "./helpers/onboarding-fakes";

// The free-model eval case: English words, a French market. The reply language follows the words, never the country.
const ENGLISH_FRANCE = "A budgeting app for freelancers in France";
const FRENCH = "Une application de suivi du sommeil pour les infirmières de nuit";

const franceBrief = (): Brief => ({ ...emptyBrief({ projectId: "p1", createdBy: "guide" }), oneLiner: { status: "confirmed", value: ENGLISH_FRANCE }, countries: { status: "confirmed", value: ["France"] } });

describe("replyLanguage", () => {
  it("English text that names France is English", () => expect(replyLanguage(ENGLISH_FRANCE)).toBe("English"));
  it("French text is French", () => expect(replyLanguage(FRENCH)).toBe("French"));
  it("a link, a chip label or a tie names no language", () => {
    expect(replyLanguage("habito.app")).toBeUndefined();
    expect(replyLanguage("Continue")).toBeUndefined();
    expect(replyLanguage("for la")).toBeUndefined(); // one English and one French or Spanish word: not decided
  });
  it("German words that are also ordinary English never decide German alone", () => {
    expect(replyLanguage("So cool")).not.toBe("German");
    expect(replyLanguage("Plants die when you forget them")).not.toBe("German");
    expect(replyLanguage("So the plants die")).not.toBe("German"); // two ambiguous hits still lose to nothing distinctive
  });
  it("a clear German sentence is German, even with die and so in it", () => {
    expect(replyLanguage("Die App ist so einfach und schnell")).toBe("German");
  });
});

describe("respondContext names the reply language from the founder's words", () => {
  it("English text about France asks for an English reply", () => {
    const c = respondContext(franceBrief(), { action: "ask", field: "problem" }, [], ENGLISH_FRANCE);
    expect(c).toContain("Reply in English.");
    expect(c).not.toMatch(/French/);
  });
  it("French text asks for a French reply", () => {
    expect(respondContext(franceBrief(), { action: "ask", field: "problem" }, [], FRENCH)).toContain("Reply in French.");
  });
  it("an undecided message says to follow its words, not a country it names", () => {
    const c = respondContext(franceBrief(), { action: "ask", field: "problem" }, [], "habito.app");
    expect(c).not.toMatch(/Reply in [A-Z]\w+\./);
    expect(c).toContain("not the language of a country it names");
  });
});

/** A fake reply model with the failure the eval saw: told no language, it follows the country in the context. */
const countryFollower = (seen: string[]) => async (i: { context: string }): Promise<RespondHandle> => {
  seen.push(i.context);
  const lang = i.context.match(/Reply in (English|French|German|Spanish)\./)?.[1] ?? (/France/.test(i.context) ? "French" : "English");
  const text = `[${lang}] What problem does it solve for them?`;
  return { textStream: (async function* () { yield text; })(), fullStream: new ReadableStream({ start(c) { c.close(); } }), text: Promise.resolve(text), usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }) };
};

describe("an English turn about France", () => {
  it("gets an English reply", async () => {
    const { deps } = makeDeps({ script: { [ENGLISH_FRANCE]: { intent: "answer", briefPatch: { product: "A budgeting app", oneLiner: ENGLISH_FRANCE, audience: "freelancers", countries: ["France"] } } } });
    const seen: string[] = [];
    deps.respond = countryFollower(seen);
    const r = await runTurn(deps, CTX, { message: ENGLISH_FRANCE });
    expect(seen).toHaveLength(1);
    expect(r.panel.fields.find((f) => f.field === "countries")).toMatchObject({ value: ["France"] }); // the market is still recorded
    expect(r.reply.startsWith("[English]")).toBe(true);
  });
});
