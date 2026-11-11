import { scanForInjection } from "../brief/injection";
import { normalizeUrl } from "../brief/pipeline";
import { TURN_MAX_CHARS } from "./schema";

const FILE_LIKE_TLDS = new Set(["js", "ts", "tsx", "jsx", "py", "md", "json", "txt", "png", "jpg", "jpeg", "gif", "svg", "css", "html", "pdf", "yml", "yaml", "sh", "rb", "go", "rs", "java", "exe", "zip"]);
const URL_RE = /\bhttps?:\/\/[^\s<>"']+|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s<>"']*)?/i;

/** First web address in a message (with or without a scheme), normalised, or null. Bare file names such as "app.js" do not count. */
export function findUrl(message: string): string | null {
  for (const m of message.matchAll(new RegExp(URL_RE.source, "gi"))) {
    const raw = m[0].replace(/[.,;:!?)\]]+$/, "");
    const host = raw.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
    const tld = host.split(".").pop()?.toLowerCase() ?? "";
    if (!/^https?:/i.test(raw) && FILE_LIKE_TLDS.has(tld)) continue;
    if (/@/.test(message.slice(Math.max(0, (m.index ?? 0) - 1), (m.index ?? 0)))) continue; // part of an email address
    const n = normalizeUrl(raw);
    if (n) return n;
  }
  return null;
}

const CONTINUE_PHRASES = new Set([
  "continue", "continue to workspace", "continue to the workspace", "just continue", "let me in", "just let me in", "skip", "skip it", "skip all", "skip the rest",
  "that's enough", "thats enough", "that is enough", "enough", "go ahead", "go on", "proceed", "done", "i'm done", "im done", "next", "lets go", "let's go", "move on",
  "continuer", "continue la suite", "passer", "passe", "on y va", "c'est bon", "cest bon", "suivant", "laisse moi entrer", "laisse-moi entrer", "ça suffit", "ca suffit",
]);
const foldPunct = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[.!?,;:]+$/g, "").replace(/\s+/g, " ").trim();

/** The phrase list is a convenience; the Continue button is the guarantee. Only a whole short message counts. */
export const isContinuePhrase = (message: string) => CONTINUE_PHRASES.has(foldPunct(message));

/** Luhn check so order numbers and phone-like digits are not mistaken for card numbers. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export type PiiKind = "email" | "card" | "iban" | "phone" | "ssn";

/** Cheap deterministic redaction. A model-based PIIDetector runs only when this flags something (or on a URL turn). */
export function redactPii(input: string): { text: string; kinds: PiiKind[] } {
  const kinds = new Set<PiiKind>();
  let text = input;
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, () => (kinds.add("email"), "[email]"));
  text = text.replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, () => (kinds.add("iban"), "[iban]"));
  text = text.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (luhn(m.replace(/\D/g, "")) ? (kinds.add("card"), "[card]") : m));
  text = text.replace(/\b\d{3}-\d{2}-\d{4}\b/g, () => (kinds.add("ssn"), "[ssn]"));
  text = text.replace(/(?<![\w.])\+?\d[\d ()./-]{7,}\d(?!\w)/g, (m) => {
    const n = m.replace(/\D/g, "").length;
    return n >= 9 && n <= 15 ? (kinds.add("phone"), "[phone]") : m;
  });
  return { text, kinds: [...kinds] };
}

/** NFKC, no control or zero-width characters, collapsed whitespace. */
export function normalizeMessage(s: string): string {
  return s.normalize("NFKC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤﻿]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export type Guarded =
  | { ok: false; reason: "too_long" | "empty" }
  | { ok: true; text: string; url: string | null; piiKinds: PiiKind[]; injectionIds: string[]; odd: boolean; needsModelGuard: boolean };

/** Free layer, always run. `needsModelGuard` is true on a URL, any PII or injection hit, or an odd shape; the model detectors run only then. */
export function guardMessage(raw: string): Guarded {
  if (raw.length > TURN_MAX_CHARS) return { ok: false, reason: "too_long" };
  const normalized = normalizeMessage(raw);
  if (normalized === "") return { ok: false, reason: "empty" };
  const injectionIds = scanForInjection(normalized);
  const { text, kinds } = redactPii(normalized);
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const repeated = /(.)\1{14,}/u.test(text);
  const odd = repeated || (text.length >= 40 && letters / text.length < 0.5) || text.length > 1200;
  const url = findUrl(text);
  return { ok: true, text, url, piiKinds: kinds, injectionIds, odd, needsModelGuard: url !== null || kinds.length > 0 || injectionIds.length > 0 || odd };
}
