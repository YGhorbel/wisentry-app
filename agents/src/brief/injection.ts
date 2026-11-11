/**
 * Cheap, free first pass over fetched text. A hit blocks the page; the model-based detector runs after it.
 * Patterns target imperative phrases aimed at an AI, not the bare words "prompt" or "system".
 */
const PATTERNS: { id: string; re: RegExp }[] = [
  { id: "override-en", re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|context|guidelines)\b/i },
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
export function scanForInjection(text: string): string[] {
  text = text.slice(0, 200_000); // bound the work for any caller
  return PATTERNS.filter((p) => p.re.test(text)).map((p) => p.id);
}
