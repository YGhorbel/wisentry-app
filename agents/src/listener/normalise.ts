/** Text normalisation for posts. Runs before hashing, scanning, storing and prompting, so every layer sees the same string. */
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿\u{e0000}-\u{e007f}]/gu;

export function normalisePostText(raw: string, cap = 8000): string {
  return raw
    .slice(0, cap * 4) // bound the work first: NFKC can expand one character into many
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/(^|[^\w/])u\/[A-Za-z0-9_-]{2,30}/g, "$1u/[user]")
    .replace(/(^|[^\w])@[A-Za-z0-9_]{2,30}/g, "$1@[user]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, cap);
}

/** Short function words per language. Shared with the onboarding Guide, which names the reply language from them. */
export const STOPWORDS: Record<string, string[]> = {
  en: ["the", "and", "is", "to", "of", "that", "for", "with", "my", "are", "this", "have", "not", "than", "one", "use", "am", "an"],
  fr: ["le", "la", "les", "des", "une", "pour", "avec", "mon", "pas", "est", "que", "dans", "sur", "et", "je", "un", "du"],
  de: ["der", "die", "das", "und", "ich", "ein", "eine", "nicht", "für", "mit", "auf", "ist", "so", "auch", "dem", "mein"],
  es: ["el", "la", "los", "las", "una", "para", "con", "que", "es", "en", "por", "mi", "más", "muy", "del", "un", "y"],
};

export function detectLanguage(text: string): "en" | "fr" | "de" | "es" | "und" {
  const words = text.toLowerCase().normalize("NFKC").match(/[\p{L}]+/gu) ?? [];
  let best: "en" | "fr" | "de" | "es" | "und" = "und";
  let top = 2; // fewer than 3 stopword hits is not a language
  for (const [lang, list] of Object.entries(STOPWORDS)) {
    const set = new Set(list);
    const hits = words.filter((w) => set.has(w)).length;
    if (hits > top) { top = hits; best = lang as "en" | "fr" | "de" | "es"; }
  }
  return best;
}
