// KEEP IN SYNC with agents/src/brief/robots.ts (tests/shared-ssrf.test.ts fails if they differ).
const MAX_PATTERN = 200;
const MAX_RULES = 500;

/** Minimal robots.txt check: our own User-agent group beats `*`; longest matching rule wins; Allow wins ties. */
export function robotsAllows(robotsTxt: string, userAgent: string, path: string): boolean {
  type Rule = { allow: boolean; pattern: string };
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      if (val) cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && cur) {
      lastWasAgent = false;
      if (val !== "" && val.length <= MAX_PATTERN && cur.rules.length < MAX_RULES) cur.rules.push({ allow: key === "allow", pattern: val });
    } else lastWasAgent = false;
  }
  const ua = userAgent.toLowerCase();
  const own = groups.filter((g) => g.agents.some((a) => a !== "*" && ua.includes(a)));
  const chosen = own.length ? own : groups.filter((g) => g.agents.includes("*"));
  const rules = chosen.flatMap((g) => g.rules);
  let best: { len: number; allow: boolean } | null = null;
  for (const r of rules) {
    if (!matches(r.pattern, path)) continue;
    const len = r.pattern.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

/** Linear-time glob match ('*' = any run, trailing '$' = end anchor). No regex, so a hostile pattern cannot backtrack. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*").filter((_, i, a) => i === 0 || i === a.length - 1 || a[i] !== "");
  let pos = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i === 0) {
      if (!path.startsWith(part)) return false;
      pos = part.length;
    } else if (i === parts.length - 1 && anchored) {
      return path.length - part.length >= pos && path.endsWith(part);
    } else {
      const at = path.indexOf(part, pos);
      if (at < 0) return false;
      pos = at + part.length;
    }
  }
  return anchored ? parts.length === 1 && path === parts[0] || parts.length > 1 : true;
}
