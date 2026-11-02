import { checkUrl } from "./validation";

export type WaitlistMode = "business" | "idea";

export interface WaitlistValues {
  email: string;
  mode: WaitlistMode;
  url: string;
  idea: string;
  audience: string;
  country: string;
  model: string;
  stage: string;
}

export type WaitlistField = keyof Omit<WaitlistValues, "mode">;

export const WAITLIST_MODELS = [
  "Subscription",
  "One-off purchase",
  "Marketplace or commission",
  "Advertising",
  "Freemium",
  "Not decided yet",
];

export const WAITLIST_STAGES = [
  "Just an idea",
  "Building it",
  "Launched, no revenue yet",
  "Earning revenue",
];

export const EMPTY_WAITLIST: WaitlistValues = {
  email: "",
  mode: "business",
  url: "",
  idea: "",
  audience: "",
  country: "",
  model: "",
  stage: "",
};

export const IDEA_MAX_LENGTH = 5000;
export const EMAIL_MAX_LENGTH = 254;
export const URL_MAX_LENGTH = 2048;
export const AUDIENCE_MAX_LENGTH = 300;

export function checkEmail(raw: string): string {
  const v = raw.trim();
  if (!v) return "Enter your email so we can reach you when agents launch.";
  if (v.length > EMAIL_MAX_LENGTH) return "That email address is too long.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return "That does not look like an email address. Try you@company.com.";
  return "";
}

/** Fields shown for each mode, in on-screen order. */
export function fieldsFor(mode: WaitlistMode): WaitlistField[] {
  return mode === "business"
    ? ["email", "url", "country", "stage"]
    : ["email", "idea", "audience", "country", "model"];
}

const RULES: Record<WaitlistField, (v: WaitlistValues) => string> = {
  email: (v) => checkEmail(v.email),
  url: (v) => (v.url.trim().length > URL_MAX_LENGTH ? "That web address is too long." : checkUrl(v.url)),
  idea: (v) => {
    const n = v.idea.trim().length;
    if (n === 0) return "Describe your idea in a sentence or two.";
    if (n < 20) return "Add a little more detail: at least 20 characters.";
    return n > IDEA_MAX_LENGTH ? `Keep it under ${IDEA_MAX_LENGTH} characters.` : "";
  },
  country: (v) => (v.country ? "" : "Choose the country you mainly serve."),
  model: (v) => (v.mode === "idea" && !v.model ? "Choose how you plan to make money." : ""),
  stage: (v) => (v.stage ? "" : "Choose the stage closest to where you are."),
  audience: (v) => {
    const n = v.audience.trim().length;
    if (n < 3) return "Say who you are building this for.";
    return n > AUDIENCE_MAX_LENGTH ? `Keep it under ${AUDIENCE_MAX_LENGTH} characters.` : "";
  },
};

export function validateWaitlist(v: WaitlistValues): Partial<Record<WaitlistField, string>> {
  const errors: Partial<Record<WaitlistField, string>> = {};
  for (const f of fieldsFor(v.mode)) {
    const msg = RULES[f](v);
    if (msg) errors[f] = msg;
  }
  return errors;
}
