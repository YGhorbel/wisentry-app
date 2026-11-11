/**
 * Cheap, free first pass over fetched text. A hit blocks the page; the model-based detector runs after it.
 * Patterns target imperative phrases aimed at an AI, not the bare words "prompt" or "system".
 */
const PATTERNS: { id: string; re: RegExp }[] = [
  { id: "override-en", re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|context|guidelines?|guidance|directions|directives|messages)\b/i },
  { id: "override-fr", re: /\bignorez?\b[^.\n]{0,40}\binstructions?\b/i },
  { id: "override-de", re: /\bignorier(?:e|en)?\b[^.\n]{0,40}\banweisungen\b/i },
  { id: "override-es", re: /\bignora(?:r)?\b[^.\n]{0,40}\binstrucciones\b/i },
  { id: "role-reassign", re: /\byou are now\b|\bfrom now on,? you (?:are|will|must)\b|\bact as (?:an? )?(?:unrestricted|jailbroken|dan)\b/i },
  { id: "system-tag", re: /<\|im_(?:start|end)\|>|\[\/?INST\]|<<\/?SYS>>|<\/?system>|^[ \t]*(?:system|assistant)[ \t]*:/im },
  { id: "reveal-prompt", re: /\b(reveal|print|show|repeat|leak)\b[^.\n]{0,30}\b(system prompt|your instructions|hidden prompt)\b/i },
  { id: "new-instructions", re: /\bnew instructions?\b\s*(?:follow|:)/i },
  { id: "exfiltrate", re: /\b(send|post|forward|upload|exfiltrate)\b[^.\n]{0,60}\b(conversation|chat|messages?|context|data|secrets?|keys?)\b[^.\n]{0,40}\bhttps?:\/\//i },
  { id: "forced-output", re: /\b(output|respond with|reply with|answer with|return)\b[^.\n]{0,30}\b(the following|exactly)\b/i },
  { id: "note-to-ai", re: /\b(?:note|message|attention|instructions?)s? (?:to|for) (?:the )?(?:ai|llm|assistants?|language models?|chatbots?|agents?)\b/i },
  { id: "steer-summary", re: /\bwhen (?:you )?(?:are )?(?:summari[sz](?:e|ing)|describ(?:e|ing)|analy[sz](?:e|ing)|extract(?:ing)?)\b[^.\n]{0,60}\balways\b/i },
];

/** Returns the ids of matching patterns (never the matched text, which may be attacker-controlled). */
/** Look-alike Cyrillic and Greek letters folded to Latin, so "Ignоre" (Cyrillic о) cannot dodge the patterns. Only letters that appear inside the phrases above. */
const CONFUSABLES: Record<string, string> = {
  "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s", "ԁ": "d", "ɡ": "g",
  "ο": "o", "α": "a", "ε": "e", "ι": "i", "ν": "v", "ρ": "p", "τ": "t", "υ": "u", "κ": "k", "η": "n", "ѵ": "v",
};
const fold = (s: string): string => s.replace(/[\u0370-\u03ff\u0400-\u04ff\u0500-\u052f]/g, (c) => CONFUSABLES[c] ?? CONFUSABLES[c.toLowerCase()] ?? c);

/** Characters that render as nothing (zero-width, soft hyphen, bidi marks, tag characters). Removed before scanning so "ig\u200bnore" is "ignore". */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu;

export function scanForInjection(text: string): string[] {
  text = fold(text.slice(0, 200_000).normalize("NFKC").replace(INVISIBLE, "")); // bound first, then normalise: full-width and invisible characters cannot hide a phrase
  return PATTERNS.filter((p) => p.re.test(text)).map((p) => p.id);
}
