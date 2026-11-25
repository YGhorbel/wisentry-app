import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANSWER_AGENT_ID } from "../src/answer/agent";
import { AGENT_IDS } from "../src/insights/agents";
import { OPPORTUNITY_AGENT_ID } from "../src/visibility/opportunities/agent";
import { AGENT_GUARDS } from "../src/guards/registry";

const SRC = new URL("../src/", import.meta.url).pathname;
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : []; });
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const files = walk(SRC).map((p) => p.slice(SRC.length));
const agentFiles = files.filter((f) => /\bnew Agent\(/.test(read(f)));

/** Ids written as a literal right after `new Agent({`, plus the few built from a name or a condition, listed by hand. */
const COMPUTED = [...Object.values(AGENT_IDS), OPPORTUNITY_AGENT_ID, ANSWER_AGENT_ID, "onboarding-understand", "onboarding-understand-guarded"];
const literal = agentFiles.flatMap((f) => [...read(f).matchAll(/new Agent\(\{[\s\S]{0,200}?\bid:\s*"([^"]+)"/g)].map((m) => m[1]!));
const found = new Set([...literal, ...COMPUTED]);

describe("every agent declares what it reads and what shields it", () => {
  it("each file that builds an agent is covered by the registry, and each agent found in the code is declared", () => {
    for (const f of agentFiles) expect(Object.values(AGENT_GUARDS).some((g) => g.file === f), `${f} builds an agent that is not in src/guards/registry.ts`).toBe(true);
    for (const id of found) expect(AGENT_GUARDS[id], `agent "${id}" is not declared in src/guards/registry.ts`).toBeTruthy();
  });
  it("the registry lists no agent that does not exist", () => {
    for (const id of Object.keys(AGENT_GUARDS)) expect(found.has(id), `registry entry "${id}" has no agent in the code`).toBe(true);
  });
  for (const [id, g] of Object.entries(AGENT_GUARDS)) {
    describe(id, () => {
      const text = read(g.file);
      it("the shields it declares are really in its code", () => {
        if (g.normaliser) expect(text, "UnicodeNormalizer").toContain("UnicodeNormalizer");
        if (g.detector) { expect(text, "PromptInjectionDetector").toContain("PromptInjectionDetector"); expect(text, "strict").toContain('errorStrategy: "strict"'); }
        for (const s of g.scan ?? []) expect(read(s), `${s} must call scanForInjection`).toContain("scanForInjection");
        if (g.delimiter) expect(text, `delimiter ${g.delimiter}`).toContain(g.delimiter);
      });
      it("an agent that reads outside text has a normaliser or a scan or a detector in front of it, and says its data is data", () => {
        if (g.reads !== "untrusted") return;
        expect(Boolean(g.normaliser || g.detector || g.scan?.length), "no shield declared").toBe(true);
        expect(g.delimiter, "outside text must sit inside a delimiter").toBeTruthy();
        expect(text.toLowerCase(), "the instructions must say the data is data").toMatch(/\bdata\b/);
      });
      it("tools: only the explore agent has any, and they are read-only", () => {
        const withTools = Object.entries(AGENT_GUARDS).filter(([, x]) => x.tools !== "none").map(([k]) => k);
        expect(withTools).toEqual(["insight-explore"]);
        // One file builds the three insight agents and gives tools to explore only, in one conditional spread: take that out before looking.
        const withoutExploreTools = text.replace(/\.\.\.\(mode === "explore" \? \{ tools: [^}]*\} : \{\}\)/, "");
        if (g.tools === "none") expect(withoutExploreTools, "an agent declared without tools has a tools property").not.toMatch(/new Agent\(\{[\s\S]{0,800}?\btools\s*:/);
        if (id === "insight-explore") expect(text).toMatch(/mode === "explore" \? \{ tools: deps\.tools \}/);
      });
    });
  }
  it("every agent that reads untrusted text and can write claims is held back by the evidence-id guard or the Verifier downstream", () => {
    const writers = ["insight-segments", "insight-objections", "insight-explore", "visibility-opportunities"];
    for (const id of writers) expect(read(AGENT_GUARDS[id]!.file), id).toContain("EvidenceIdGuard");
  });
});
