// Parked for the live-report flow: not rendered on the landing page for now.
"use client";

import { useState, type FormEvent } from "react";
import { track } from "@/lib/track";
import { openSampleReport } from "./actions";
import {
  FIELD_LABELS,
  MANUAL_FIELDS,
  RULES,
  URL_FIELDS,
  type FieldId,
  type FormValues,
} from "./validation";

const INDUSTRIES = [
  "Health and fitness",
  "Personal finance",
  "Education and language learning",
  "Food and hospitality",
  "Consumer app",
  "Marketplace",
  "Other",
];

const EMPTY: FormValues = { url: "", industry: "", desc: "", problem: "" };
type Errors = Partial<Record<FieldId, string>>;

function Err({ id, msg }: { id: FieldId; msg?: string }) {
  if (!msg) return null;
  return (
    <p className="lp-err" id={`${id}-err`}>
      <svg
        className="od-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6M12 16.5h.01" />
      </svg>
      <span>{msg}</span>
    </p>
  );
}

export function StartupInput() {
  const [manual, setManual] = useState(false);
  const [values, setValues] = useState<FormValues>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [bad, setBad] = useState<FieldId[]>([]);
  const [submitted, setSubmitted] = useState(false);

  const set = (key: keyof FormValues, id: FieldId, value: string) => {
    const next = { ...values, [key]: value };
    setValues(next);
    if (errors[id] && !RULES[id](next)) setErrors((e) => ({ ...e, [id]: "" }));
  };
  const validate = (id: FieldId) => setErrors((e) => ({ ...e, [id]: RULES[id](values) }));
  const focusField = (id: string) => document.getElementById(id)?.focus();
  const describe = (id: FieldId, help?: string) =>
    [help, errors[id] ? `${id}-err` : undefined].filter(Boolean).join(" ") || undefined;
  const invalid = (id: FieldId) => (errors[id] ? true : undefined);

  const toggle = () => {
    const next = !manual;
    setManual(next);
    setBad([]);
    setSubmitted(false);
    if (next) track("manual_description_selected");
    setTimeout(() => focusField(next ? "f-name" : "f-url"), 0);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(false);
    const ids = manual ? MANUAL_FIELDS : URL_FIELDS;
    const next: Errors = {};
    const failing = ids.filter((id) => {
      next[id] = RULES[id](values);
      return next[id];
    });
    setErrors((prev) => ({ ...prev, ...next }));
    setBad(failing.length > 1 ? failing : []);
    if (failing.length) {
      focusField(failing[0]);
      return;
    }
    track("startup_input_submitted");
    setSubmitted(true);
  };

  return (
    <form
      className="lp-paper lp-hero-form"
      id="hero-form"
      noValidate
      aria-label="Start your market intelligence report"
      onSubmit={onSubmit}
    >
      {bad.length > 0 && (
        <div className="lp-summary" role="alert">
          <p>Please fix {bad.length} fields:</p>
          <ul>
            {bad.map((id) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    focusField(id);
                  }}
                >
                  {FIELD_LABELS[id]}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div id="mode-url" hidden={manual}>
        <div className="lp-field">
          <label htmlFor="f-url">Your startup website</label>
          <input
            id="f-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://yourstartup.com"
            value={values.url}
            aria-invalid={invalid("f-url")}
            aria-describedby={describe("f-url", "f-url-help")}
            onChange={(e) => set("url", "f-url", e.target.value)}
            onBlur={() => validate("f-url")}
          />
          <p className="lp-help" id="f-url-help">Paste the address of your product or landing page.</p>
          <Err id="f-url" msg={errors["f-url"]} />
        </div>
      </div>

      <div id="mode-manual" hidden={!manual}>
        <div className="lp-field">
          <label htmlFor="f-name">
            Startup name <span className="lp-opt">(optional)</span>
          </label>
          <input id="f-name" name="startup" type="text" autoComplete="organization" />
        </div>
        <div className="lp-field">
          <label htmlFor="f-industry">Industry</label>
          <select
            id="f-industry"
            name="industry"
            value={values.industry}
            aria-invalid={invalid("f-industry")}
            aria-describedby={describe("f-industry")}
            onChange={(e) => set("industry", "f-industry", e.target.value)}
            onBlur={() => validate("f-industry")}
          >
            <option value="">Choose an industry</option>
            {INDUSTRIES.map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
          <Err id="f-industry" msg={errors["f-industry"]} />
        </div>
        <div className="lp-field">
          <label htmlFor="f-desc">Short description</label>
          <textarea
            id="f-desc"
            name="description"
            rows={3}
            value={values.desc}
            aria-invalid={invalid("f-desc")}
            aria-describedby={describe("f-desc", "f-desc-help")}
            onChange={(e) => set("desc", "f-desc", e.target.value)}
            onBlur={() => validate("f-desc")}
          />
          <p className="lp-help" id="f-desc-help">
            What are you building, and for whom? One or two sentences.
          </p>
          <Err id="f-desc" msg={errors["f-desc"]} />
        </div>
        <div className="lp-field">
          <label htmlFor="f-problem">Problem you solve</label>
          <textarea
            id="f-problem"
            name="problem"
            rows={2}
            value={values.problem}
            aria-invalid={invalid("f-problem")}
            aria-describedby={describe("f-problem")}
            onChange={(e) => set("problem", "f-problem", e.target.value)}
            onBlur={() => validate("f-problem")}
          />
          <Err id="f-problem" msg={errors["f-problem"]} />
        </div>
      </div>

      <button className="lp-btn lp-btn-primary lp-btn-block" type="submit">
        Discover my audience
      </button>
      <button
        className="lp-linkbtn"
        type="button"
        id="mode-toggle"
        aria-controls="mode-manual mode-url"
        aria-expanded={manual}
        onClick={toggle}
      >
        {manual
          ? "Have a website? Enter the web address instead."
          : "No website yet? Describe your startup instead."}
      </button>
      <p className="lp-note">
        No account needed to start. The live preview is not available yet, so this page shows a sample
        report.
      </p>

      <div className="lp-status" role="status" aria-live="polite" hidden={!submitted}>
        {submitted && (
          <>
            <p>The live report is not available yet. Nothing was sent or saved.</p>
            <button className="lp-btn lp-btn-line lp-btn-sm" type="button" onClick={openSampleReport}>
              Open the sample report
            </button>
          </>
        )}
      </div>
    </form>
  );
}
