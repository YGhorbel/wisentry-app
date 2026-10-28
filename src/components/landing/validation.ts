export type FieldId = "f-url" | "f-industry" | "f-desc" | "f-problem";

export interface FormValues {
  url: string;
  industry: string;
  desc: string;
  problem: string;
}

export function checkUrl(raw: string): string {
  const v = raw.trim();
  if (!v) return "Enter your startup website, for example https://yourstartup.com.";
  if (/\s/.test(v)) return "Website addresses cannot contain spaces. Check for a stray space.";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^https?:\/\//i.test(v)) {
    return "Use an address that starts with https:// or http://.";
  }
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return "That does not look like a web address. Try https://yourstartup.com.";
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) {
    return "Add a domain ending such as .com or .io, for example https://yourstartup.com.";
  }
  return "";
}

export const RULES: Record<FieldId, (v: FormValues) => string> = {
  "f-url": (v) => checkUrl(v.url),
  "f-industry": (v) => (v.industry ? "" : "Choose the industry closest to your startup."),
  "f-desc": (v) => {
    const n = v.desc.trim().length;
    if (n === 0) return "Describe what you are building and for whom, in a sentence or two.";
    return n < 20 ? "Add a little more detail: at least 20 characters, so the report can be specific." : "";
  },
  "f-problem": (v) => {
    const n = v.problem.trim().length;
    if (n === 0) return "Say which problem your startup solves.";
    return n < 10 ? "Add a few more words about the problem." : "";
  },
};

export const FIELD_LABELS: Record<FieldId, string> = {
  "f-url": "Startup website",
  "f-industry": "Industry",
  "f-desc": "Short description",
  "f-problem": "Problem you solve",
};

export const URL_FIELDS: FieldId[] = ["f-url"];
export const MANUAL_FIELDS: FieldId[] = ["f-industry", "f-desc", "f-problem"];
