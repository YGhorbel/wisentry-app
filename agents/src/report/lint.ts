/**
 * P7: deterministic prose lint for report sentences (a code check after generation, never a prompt). Returns the names of the rules that matched.
 * Brand rules from docs/design-brief.md: no old/competitor name "Revnu", no prices or `$` text, no invented statistics.
 */
const RULES: Array<[string, RegExp]> = [
  ["hype", /\b(game[- ]?chang\w*|revolutioni[sz]\w*|cutting[- ]edge|best[- ]in[- ]class|world[- ]class|seamless\w*|unlock\w*|supercharg\w*|next[- ]level|groundbreaking|state[- ]of[- ]the[- ]art|turbocharg\w*)\b/i],
  ["filler", /\b(it'?s worth noting|it is worth noting|let'?s dive|dive (in|into|deep)|in today'?s (fast[- ]paced|digital)|at the end of the day|needless to say|in conclusion|delve)\b/i],
  ["invented_stat", /\b(studies (show|suggest|have shown)|research (shows|suggests)|experts (say|agree)|according to (research|experts|studies)|statistics show|survey(s)? (show|found))\b/i],
  ["money", /[$€£]\s?\d|\b\d[\d,.]*\s?(usd|eur|dollars|euros)\b/i],
  ["competitor_name", /\brevnu\b/i],
];

export function lintProse(text: string): string[] {
  return RULES.filter(([, re]) => re.test(text)).map(([name]) => name);
}
