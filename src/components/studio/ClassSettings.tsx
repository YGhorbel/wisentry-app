"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import {
  AUDIENCE_COPY, BUSINESS_CLASSES, CLASS_CHANGE_REFUSALS, CLASS_LABELS, ClassChangeAccepted, type BusinessClass, type ClassChangeRefusal,
} from "@/lib/studio/classes";
import { useClassView } from "./class-view";

const card = "flex min-w-0 flex-col gap-3 rounded-xl border border-(--app-divider) bg-white p-4";
const note = "text-sm text-(--app-text-muted)";
const action = "text-(--app-link) underline underline-offset-4";

type Outcome = { kind: "sent" } | { kind: "consent" } | { kind: "refused"; code: ClassChangeRefusal } | { kind: "rate_limited" } | { kind: "error" };

const REFUSAL_TEXT: Readonly<Record<ClassChangeRefusal, string>> = {
  onboarding: "Finish onboarding first. The Guide sets your class there.",
  no_class: "Your project has no class yet. Finish onboarding first.",
  same_class: "Your project already has this class.",
  daily_limit: "You can change the class once a day. A request is already open or was approved today.",
};

/**
 * C5: the project's business class. It reads the class view the Studio layout loaded (no fetch on mount). A change is only a request:
 * it opens a "Review a change to your Brief" item in the Inbox and the class changes when the founder approves it there. The POST goes
 * to our own same-origin gateway, which needs consent and a session.
 */
export async function requestClassChange(to: BusinessClass, fetchFn: typeof fetch = fetch): Promise<Outcome> {
  try {
    const res = await fetchFn("/api/projects/class", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ class: to }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 202 && ClassChangeAccepted.safeParse(body).success) return { kind: "sent" };
    const code = body && typeof body === "object" && "error" in body ? (body as { error: unknown }).error : null;
    if (res.status === 403 && code === "consent_required") return { kind: "consent" };
    if (res.status === 429) return { kind: "rate_limited" };
    if (res.status === 409 && (CLASS_CHANGE_REFUSALS as readonly unknown[]).includes(code)) return { kind: "refused", code: code as ClassChangeRefusal };
    return { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

function OutcomeNote({ outcome }: { outcome: Outcome }) {
  if (outcome.kind === "sent") {
    return (
      <p role="status" className={note}>
        Waiting for your approval in <Link href="/studio/inbox" className={action}>Inbox</Link>. The class changes once you approve it.
      </p>
    );
  }
  if (outcome.kind === "consent") {
    return (
      <p role="alert" className={note}>
        Accept the current terms first, then ask again. <Link href="/onboarding" className={action}>Review the terms</Link>
      </p>
    );
  }
  if (outcome.kind === "rate_limited") return <p role="alert" className={note}>Too many requests. Try again in a minute.</p>;
  if (outcome.kind === "refused") return <p role="alert" className={note}>{REFUSAL_TEXT[outcome.code]}</p>;
  return <p role="alert" className={note}>Could not send the request. Nothing was changed. Try again.</p>;
}

export function ClassSettings() {
  const view = useClassView();
  const [to, setTo] = useState<BusinessClass | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (!view) {
    return (
      <section aria-labelledby="class-h" className={card}>
        <h2 id="class-h" className="text-xl">Business class</h2>
        <p className={note}>Business class settings are available in development only for now.</p>
      </section>
    );
  }
  const current = view.class;
  const submit = async () => {
    if (!to || busy) return;
    setBusy(true);
    setOutcome(await requestClassChange(to));
    setBusy(false);
  };
  return (
    <section aria-labelledby="class-h" className={card}>
      <h2 id="class-h" className="text-xl">Business class</h2>
      <p className="break-words text-(--app-text)">{current ? CLASS_LABELS[current] : "Not set yet"}</p>
      <p className={note}>Studio and your dashboard speak about your {AUDIENCE_COPY[view.audienceNoun]} and show the views this class allows.</p>
      {view.briefRerun ? <p className={note}>Your class changed. Run the Brief again so it fits the new class.</p> : null}
      {current ? (
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
          <legend className={note}>Change class (you approve it in Inbox, at most once a day)</legend>
          {BUSINESS_CLASSES.filter((c) => c !== current).map((c) => (
            <label key={c} className="flex items-center gap-2 text-(--app-text)">
              <input type="radio" name="business-class" value={c} checked={to === c} onChange={() => setTo(c)} /> {CLASS_LABELS[c]}
            </label>
          ))}
          <Button type="button" variant="outline" className="min-h-11 w-fit sm:min-h-8" disabled={!to || busy} onClick={() => void submit()}>
            Request change
          </Button>
        </fieldset>
      ) : (
        <p className={note}>The Guide sets your class when you finish onboarding.</p>
      )}
      {outcome ? <OutcomeNote outcome={outcome} /> : null}
    </section>
  );
}
