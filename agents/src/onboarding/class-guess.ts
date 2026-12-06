import type { Brief } from "../brief/schema";
import { BUSINESS_CLASSES, type BusinessClass } from "../registry/classes";

/**
 * C4 of ADR #179 (Q14): the class the Guide proposes, from the Brief's own words. Code only, no model, nothing logged. It is only a
 * proposal: the founder picks the class from chips, and the chip order is all this changes. Null means nothing to go on.
 */
const EXPLICIT: Array<[RegExp, BusinessClass]> = [[/\bb2b2c\b/i, "b2b2c"], [/\bb2b\b/i, "b2b"], [/\bb2c\b/i, "b2c"]];
const MARKETPLACE = /\b(marketplaces?|two-sided|platform connecting)\b/i;
const BUSINESS = /\b(business(es)?|compan(y|ies)|teams?|enterprises?|saas|agenc(y|ies)|startups?|smbs?|clinics?|gyms?|restaurants?|retailers?|merchants?|brands?|employers?|crm|b2b sales|sales teams?|pipelines?|invoic(e|es|ing)|payroll|procurement|vendors?|clients?)\b/i;
const CONSUMER = /\b(consumers?|people|parents?|families|famil(y)|students?|kids|children|moms?|dads?|patients?|members?|fans?|gamers?|shoppers?|travell?ers?|home ?owners?|individuals?|personal|hobbyists?|couples?|pet owners?)\b/i;

const TEXT_FIELDS = ["product", "oneLiner", "audience", "problem"] as const;

function words(b: Brief): string {
  const parts: string[] = [];
  for (const f of TEXT_FIELDS) if (typeof b[f].value === "string") parts.push(b[f].value as string);
  const kw = b.keywords.value;
  if (Array.isArray(kw)) parts.push(...kw.filter((k): k is string => typeof k === "string"));
  return parts.join(" \n ").slice(0, 4000);
}

export function guessClass(b: Brief): BusinessClass | null {
  const t = words(b);
  if (!t.trim()) return null;
  for (const [re, cls] of EXPLICIT) if (re.test(t)) return cls;
  if (MARKETPLACE.test(t)) return "b2b2c";
  const biz = BUSINESS.test(t), con = CONSUMER.test(t);
  if (biz && con) return "b2b2c";
  if (biz) return "b2b";
  if (con) return "b2c";
  return null;
}

/** The chip order: the proposal first, then the other classes in their usual order. */
export function orderClasses(proposed: BusinessClass | null): BusinessClass[] {
  return proposed ? [proposed, ...BUSINESS_CLASSES.filter((c) => c !== proposed)] : [...BUSINESS_CLASSES];
}
