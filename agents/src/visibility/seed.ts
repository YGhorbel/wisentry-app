import type { Brief } from "../brief/schema";
import { sha256 } from "../listener/post";
import type { VisStore } from "./store";
import { competitorKey } from "./competitor-key";
import { newEntityId, newPromptId, type Entity, type Prompt } from "./types";

export const MAX_SEEDED_PROMPTS = 20;
const MAX_KEYWORDS = 5;
const MAX_VS = 3;
const MAX_SUGGESTED = 10;

export type SuggestOutcome = { kind: "ok"; prompts: string[]; usage?: { inputTokens: number; outputTokens: number } } | { kind: "error"; cause?: string; usage?: { inputTokens: number; outputTokens: number } };
export type SuggestPrompts = (b: { product?: string; oneLiner?: string; audience?: string; problem?: string; keywords?: string[] }, opts?: { signal?: AbortSignal }) => Promise<SuggestOutcome>;
export type SeedResult = { entities: number; prompts: number; skipped: Record<string, number>; suggester: "ok" | "error" | "off" };

/** Case and spacing do not make a new prompt. */
export const promptHash = (text: string): string => sha256(text.trim().toLowerCase().replace(/\s+/g, " "));
export const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "x";

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** "https://www.lumen.example/x" or "lumen.example" gives "lumen.example"; a plain name gives undefined. */
export function hostFrom(input: string): string | undefined {
  const t = input.trim();
  if (!t || /\s/.test(t)) return undefined;
  try {
    const h = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^www\./, "");
    return HOST.test(h) ? h : undefined;
  } catch {
    return undefined;
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-word, case-insensitive, any script. */
export const namesIn = (text: string, names: string[]): boolean =>
  names.filter(Boolean).some((n) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, "iu").test(text));

type Known = { status: string; value?: unknown };
const usable = (f: Known): boolean => f.status === "observed" || f.status === "inferred" || f.status === "confirmed";
const str = (f: Known): string | undefined => (usable(f) && typeof f.value === "string" && f.value.trim() ? f.value.trim() : undefined);
const list = (f: Known): string[] => (usable(f) && Array.isArray(f.value) ? f.value.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : []);

/**
 * Brand, competitors and prompts from the Brief (only fields that are not missing). It only adds: anything already stored
 * (including what the founder edited or removed from the Brief since) is left alone and counted as already_present.
 */
export async function seedFromBrief(store: VisStore, brief: Brief, deps: { suggestPrompts?: SuggestPrompts }): Promise<SeedResult> {
  const p = brief.projectId;
  const skipped: Record<string, number> = {};
  const skip = (id: string) => { skipped[id] = (skipped[id] ?? 0) + 1; };
  const product = str(brief.product);
  if (!product) { skip("no_brand"); return { entities: 0, prompts: 0, skipped, suggester: "off" }; }

  const existing = await store.listEntities(p);
  let entities = 0;
  const addEntity = async (e: Omit<Entity, "id" | "projectId" | "source" | "enabled">) => {
    if (e.kind === "brand" ? existing.some((x) => x.kind === "brand") : existing.some((x) => x.entityKey === e.entityKey)) { skip("already_present"); return; }
    const saved = await store.saveEntity({ ...e, id: newEntityId(), projectId: p, source: "brief", enabled: true });
    existing.push(saved);
    entities++;
  };

  const siteHost = brief.sourceUrl ? hostFrom(brief.sourceUrl) : undefined;
  const label = siteHost?.split(".")[0];
  await addEntity({ kind: "brand", name: product, domains: siteHost ? [siteHost] : [], aliases: label && label.toLowerCase() !== product.toLowerCase() ? [label] : [], entityKey: competitorKey({ name: product, domain: siteHost }) });
  const competitors = list(brief.competitors);
  for (const c of competitors) {
    const host = hostFrom(c);
    await addEntity({ kind: "competitor", name: c.slice(0, 120), domains: host ? [host] : [], aliases: [], entityKey: competitorKey(c) });
  }

  const brandNames = [product, ...(label ? [label] : [])];
  const audience = str(brief.audience);
  const candidates: { text: string; origin: "brief" | "suggested" }[] = [];
  for (const kw of list(brief.keywords).slice(0, MAX_KEYWORDS)) {
    candidates.push({ text: `best ${kw}`, origin: "brief" });
    if (audience) candidates.push({ text: `${kw} for ${audience}`, origin: "brief" });
  }
  for (const c of competitors.slice(0, MAX_VS)) candidates.push({ text: `${product} vs ${c}`, origin: "brief" });

  let suggester: SeedResult["suggester"] = "off";
  if (deps.suggestPrompts) {
    const r = await deps.suggestPrompts({ product, oneLiner: str(brief.oneLiner), audience, problem: str(brief.problem), keywords: list(brief.keywords) });
    suggester = r.kind;
    if (r.kind === "ok") {
      for (const t of r.prompts.slice(0, MAX_SUGGESTED)) {
        if (namesIn(t, brandNames)) { skip("branded_suggestion"); continue; }
        candidates.push({ text: t, origin: "suggested" });
      }
    }
  }

  const stored = await store.listPrompts(p);
  const seen = new Set(stored.map((x) => x.textHash));
  const language = list(brief.languages)[0];
  const country = list(brief.countries)[0];
  let prompts = 0;
  for (const c of candidates) {
    const text = c.text.replace(/\s+/g, " ").trim();
    if (text.length < 5 || text.length > 120) continue;
    const hash = promptHash(text);
    if (seen.has(hash)) { skip("already_present"); continue; }
    if (stored.length + prompts >= MAX_SEEDED_PROMPTS) break;
    seen.add(hash);
    const prompt: Prompt = { id: newPromptId(), projectId: p, text, textHash: hash, tags: [], systemTags: [namesIn(text, brandNames) ? "branded" : "non_branded"], source: c.origin, enabled: true, ...(language ? { language } : {}), ...(country ? { country } : {}) };
    await store.savePrompt(prompt);
    prompts++;
  }

  await store.saveSettings({ ...(await store.getSettings(p)), seededBriefVersion: brief.version });
  return { entities, prompts, skipped, suggester };
}
