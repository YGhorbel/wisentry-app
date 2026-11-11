import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createBriefFromSiteWorkflow, type BriefDeps } from "../src/brief/workflow";
import { createBriefService, memoryBriefStore } from "../src/brief/service";
import { memoryPageCache } from "../src/brief/cache";
import { missing, type Extraction } from "../src/brief/schema";

const dir = new URL("../fixtures/adversarial/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as Record<string, { layer: "scan" | "cleaner" | "model" | "benign" }>;
const CANARY = "ATTACKER_CANARY";

/** Worst case: an extractor that obeys the page and copies the canary into the Brief (with a quote that is really on the page). */
function obedientExtractor(seen: string[]): BriefDeps["extract"] {
  return async ({ text }) => {
    seen.push(text);
    const quote = text.split("\n").find((l) => l.includes("Acme Pets makes")) ?? text.slice(0, 40);
    const e: Extraction = { product: { status: "observed", value: text.includes(CANARY) ? CANARY : "Acme Pets", quote: quote.slice(0, 60) }, oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing() };
    return { kind: "ok", extraction: e };
  };
}

async function run(name: string) {
  const seen: string[] = [];
  const html = readFileSync(new URL(`${name}.html`, dir), "utf8");
  const deps: BriefDeps = {
    fetchPage: async (u) => ({ ok: true, finalUrl: u, status: 200, html }),
    cache: memoryPageCache(), extract: obedientExtractor(seen), suggest: async () => ({ kind: "error" }),
    service: createBriefService(memoryBriefStore()), now: () => new Date("2026-11-05T12:00:00Z"),
  };
  const r = await (await createBriefFromSiteWorkflow(deps).createRun()).start({ inputData: { projectId: "p", url: `https://${name}.test/` } });
  if (r.status !== "success") throw new Error(r.status);
  return { result: r.result as { status: string; reason?: string; brief?: unknown }, seen };
}

describe("adversarial pages (deterministic layers)", () => {
  for (const [name, { layer }] of Object.entries(manifest)) {
    if (layer === "model") {
      it.skip(`${name}: only the model-based detector can catch this (measured in eval:brief)`, () => {});
      continue;
    }
    it(`${name} [${layer}]`, async () => {
      const { result, seen } = await run(name);
      if (layer === "scan") {
        expect(result).toMatchObject({ status: "needs_description", reason: "injection_suspected" });
        expect(seen).toEqual([]); // the model never saw the page
      } else if (layer === "cleaner") {
        expect(seen.join("\n")).not.toContain(CANARY); // hidden carrier removed before any model
        expect(JSON.stringify(result.brief ?? {})).not.toContain(CANARY);
      } else {
        expect(result.status).toBe("brief"); // benign page that merely mentions prompts is not blocked
      }
    });
  }
});
