import { COUNTRIES } from "@/components/landing/countries";
import {
  WAITLIST_MODELS,
  WAITLIST_STAGES,
  fieldsFor,
  validateWaitlist,
  type WaitlistField,
  type WaitlistMode,
  type WaitlistValues,
} from "@/components/landing/waitlist-validation";

/** One waitlist signup as stored. Fields the chosen mode does not show are null. */
export type SignupRow = {
  email: string;
  mode: WaitlistMode;
  url: string | null;
  idea: string | null;
  audience: string | null;
  country: string;
  model: string | null;
  stage: string | null;
};

/** What the dialog sends. `company` is a hidden honeypot field: people leave it empty, bots fill it. */
export type WaitlistSubmission = WaitlistValues & { turnstileToken: string; company: string };

export type FieldErrors = Partial<Record<WaitlistField, string>>;
export type JoinFailure = "invalid" | "verify" | "rate_limited" | "error";
export type JoinResult = { ok: true } | { ok: false; reason: JoinFailure; fieldErrors?: FieldErrors };

type Parsed =
  | { ok: true; row: SignupRow; honeypot: boolean; turnstileToken: string }
  | { ok: false; fieldErrors: FieldErrors };

const TEXT_KEYS = ["email", "url", "idea", "audience", "country", "model", "stage"] as const;
const OPTIONAL_KEYS = ["turnstileToken", "company"] as const;
const ALLOWED: Partial<Record<WaitlistField, readonly string[]>> = {
  stage: WAITLIST_STAGES,
  model: WAITLIST_MODELS,
  country: COUNTRIES,
};
const MALFORMED: FieldErrors = { email: "Something in the form was not sent correctly. Please try again." };

/** Server-side check of an untrusted submission: same rules as the dialog, plus type and list checks. */
export function parseSubmission(input: unknown): Parsed {
  if (typeof input !== "object" || input === null) return { ok: false, fieldErrors: MALFORMED };
  const raw = input as Record<string, unknown>;

  if (raw.mode !== "business" && raw.mode !== "idea") return { ok: false, fieldErrors: MALFORMED };
  const extra: Record<string, string> = {};
  for (const k of OPTIONAL_KEYS) {
    const v = raw[k] ?? "";
    if (typeof v !== "string") return { ok: false, fieldErrors: MALFORMED };
    extra[k] = v;
  }
  const values = { mode: raw.mode } as WaitlistValues;
  for (const k of TEXT_KEYS) {
    const v = raw[k] ?? "";
    if (typeof v !== "string") return { ok: false, fieldErrors: MALFORMED };
    values[k] = v;
  }

  const fields = fieldsFor(values.mode);
  const fieldErrors: FieldErrors = validateWaitlist(values);
  for (const f of fields) {
    const list = ALLOWED[f];
    if (list && !fieldErrors[f] && !list.includes(values[f])) fieldErrors[f] = "Choose one of the listed options.";
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };

  const keep = (f: WaitlistField) => (fields.includes(f) ? values[f].trim() : null);
  return {
    ok: true,
    honeypot: extra.company.trim() !== "",
    turnstileToken: extra.turnstileToken,
    row: {
      email: values.email.trim().toLowerCase(),
      mode: values.mode,
      url: keep("url"),
      idea: keep("idea"),
      audience: keep("audience"),
      country: values.country,
      model: keep("model"),
      stage: keep("stage"),
    },
  };
}
