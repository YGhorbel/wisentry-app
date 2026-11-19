/**
 * A14 log upload: line parsers for Common, Combined and CloudFront standard (W3C) logs.
 * A parsed line is transient: it carries the IP only so the caller can check it against vendor ranges, then drops it.
 * Nothing here logs, throws on bad input, or keeps a raw line.
 */
export type LogFormat = "common" | "combined" | "cloudfront";
export type LogFormatChoice = LogFormat | "auto";

export type ParsedHit = { ip: string; path: string; userAgent?: string; day: string };

/** A line longer than this is counted as malformed and never parsed. */
export const MAX_LINE_CHARS = 65_536;

/** Yield lines from a stream of strings or bytes without holding the whole file. Over-long lines come out as "". */
export async function* readLines(source: AsyncIterable<string | Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8");
  let carry = "";
  let overflow = false;
  for await (const chunk of source) {
    carry += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = carry.indexOf("\n")) !== -1) {
      const line = carry.slice(0, nl).replace(/\r$/, "");
      carry = carry.slice(nl + 1);
      yield overflow || line.length > MAX_LINE_CHARS ? "\u0000" : line;
      overflow = false;
    }
    if (carry.length > MAX_LINE_CHARS) {
      carry = "";
      overflow = true;
    }
  }
  const last = carry.replace(/\r$/, "");
  if (overflow || last.length > MAX_LINE_CHARS) yield "\u0000";
  else if (last !== "") yield last;
}

const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

/** "10/Oct/2000:13:55:36 -0700" to a UTC day "2000-10-10". Null when it is not a real date. */
function clfDay(ts: string): string | null {
  const m = /^(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(ts);
  if (!m || !(m[2] in MONTHS)) return null;
  const [, d, mon, y, hh, mm, ss, sign, oh, om] = m;
  const t = Date.UTC(Number(y), MONTHS[mon], Number(d), Number(hh), Number(mm), Number(ss));
  const offset = (Number(oh) * 60 + Number(om)) * 60_000 * (sign === "-" ? -1 : 1);
  const date = new Date(t - offset);
  if (Number.isNaN(date.getTime()) || Number(d) > 31 || Number(hh) > 23) return null;
  return date.toISOString().slice(0, 10);
}

const CLF_RE = /^(\S+) \S+ \S+ \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (?:\d{3}|-) (?:\d+|-)(?: "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)")?\s*$/;

const cleanPath = (raw: string): string | null => {
  const cut = raw.split(/[?#]/)[0];
  if (!cut) return null;
  return cut.startsWith("/") ? cut : `/${cut}`;
};

export function parseLine(line: string, format: "common" | "combined"): ParsedHit | null {
  const m = CLF_RE.exec(line);
  if (!m) return null;
  const day = clfDay(m[2]);
  const parts = m[3].split(" ");
  if (!day || parts.length < 2 || !parts[1]) return null;
  const path = cleanPath(parts[1]);
  if (!path) return null;
  const ua = format === "combined" ? m[4] : undefined;
  return { ip: m[1], path, day, ...(ua ? { userAgent: ua } : {}) };
}

function decodeField(v: string): string {
  const s = v;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export interface LineParser {
  /** A hit, "skip" for a comment or blank line, or null for a malformed line. */
  parse(line: string): ParsedHit | "skip" | null;
}

export function createLineParser(choice: LogFormatChoice): LineParser {
  let fields: string[] | null = null;
  return {
    parse(line) {
      if (line.trim() === "") return "skip";
      if (line.startsWith("#")) {
        if (choice === "common" || choice === "combined") return null;
        const f = /^#Fields:\s*(.+)$/.exec(line);
        if (f) fields = f[1].trim().split(/\s+/).map((x) => x.toLowerCase());
        return "skip";
      }
      const isCf = choice === "cloudfront" || (choice === "auto" && fields !== null);
      if (!isCf) return parseLine(line, choice === "common" ? "common" : "combined");
      if (!fields) return null;
      const cols = line.split("\t");
      if (cols.length !== fields.length) return null;
      const at = (name: string) => {
        const i = fields!.indexOf(name);
        return i === -1 ? undefined : cols[i];
      };
      const date = at("date");
      const ip = at("c-ip");
      const stem = at("cs-uri-stem");
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || !ip || !stem) return null;
      const path = cleanPath(stem);
      if (!path) return null;
      const uaRaw = at("cs(user-agent)");
      const ua = uaRaw && uaRaw !== "-" ? decodeField(uaRaw) : undefined;
      return { ip, path, day: date, ...(ua ? { userAgent: ua } : {}) };
    },
  };
}
