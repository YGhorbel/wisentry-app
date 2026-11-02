"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { CheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/shadcn/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/shadcn/field";
import { Input } from "@/components/shadcn/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { Textarea } from "@/components/shadcn/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/shadcn/toggle-group";
import { track } from "@/lib/track";
import { submitWaitlist, warmWaitlist } from "@/lib/waitlist";
import type { JoinFailure } from "@/server/waitlist/submission";
import { COUNTRIES } from "./countries";
import {
  EMPTY_WAITLIST,
  IDEA_MAX_LENGTH,
  WAITLIST_MODELS,
  WAITLIST_STAGES,
  fieldsFor,
  validateWaitlist,
  type WaitlistField,
  type WaitlistMode,
  type WaitlistValues,
} from "./waitlist-validation";

type Errors = Partial<Record<WaitlistField, string>>;

const FAIL_MESSAGE: Record<JoinFailure, string> = {
  invalid: "Please check the highlighted fields.",
  verify: "We could not confirm you are human. Please try again.",
  rate_limited: "Too many tries. Please wait a few minutes and try again.",
  error: "Something went wrong. Please try again in a moment.",
};

function SelectField({
  field, label, placeholder, options, value, error, onChange,
}: {
  field: WaitlistField;
  label: string;
  placeholder: string;
  options: string[];
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={`wl-${field}`}>{label}</FieldLabel>
      <Select value={value} onValueChange={(v) => onChange(v ?? "")}>
        <SelectTrigger id={`wl-${field}`} className="w-full data-[size=default]:h-10" aria-invalid={Boolean(error)}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((o) => (
              <SelectItem key={o} value={o}>{o}</SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <FieldError>{error}</FieldError>
    </Field>
  );
}

/** Pop-up waitlist form: email plus either a business URL or a short idea description. */
export function WaitlistDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [values, setValues] = useState<WaitlistValues>(EMPTY_WAITLIST);
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "failed">("idle");
  const [failure, setFailure] = useState<JoinFailure>("error");
  const [token, setToken] = useState("");
  const turnstile = useRef<TurnstileInstance | undefined>(undefined);
  const honeypot = useRef<HTMLInputElement>(null);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  // Wake the (idle-paused) database while the person fills in the form.
  useEffect(() => {
    if (open) void warmWaitlist();
  }, [open]);

  const set = <K extends keyof WaitlistValues>(key: K, value: WaitlistValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    if (key !== "mode") setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const setMode = (mode: WaitlistMode) => {
    setValues((v) => ({ ...v, mode }));
    setErrors({});
  };
  const invalid = (f: WaitlistField) => Boolean(errors[f]);
  const shows = (f: WaitlistField) => fieldsFor(values.mode).includes(f);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const found = validateWaitlist(values);
    setErrors(found);
    const first = fieldsFor(values.mode).find((f) => found[f]);
    if (first) {
      document.getElementById(`wl-${first}`)?.focus();
      return;
    }
    setStatus("sending");
    let reason: JoinFailure = "error";
    try {
      const result = await submitWaitlist({ ...values, turnstileToken: token, company: honeypot.current?.value ?? "" });
      if (result.ok) {
        track("waitlist_submitted");
        setStatus("done");
        return;
      }
      reason = result.reason;
      if (result.fieldErrors) setErrors(result.fieldErrors);
    } catch {
      // Network error or a stale page after a deploy: the person can simply retry.
    }
    setFailure(reason);
    setStatus("failed");
    // A Turnstile token works once; get a fresh one for the retry.
    setToken("");
    turnstile.current?.reset();
  }

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (!next && status === "done") {
      setValues(EMPTY_WAITLIST);
      setErrors({});
      setStatus("idle");
    }
  }

  const closeButton = (
    <DialogClose
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-3 right-3 text-ice hover:bg-ink hover:text-white"
        />
      }
    >
      <XIcon />
      <span className="sr-only">Close</span>
    </DialogClose>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-white p-0 sm:max-w-lg"
      >
        {status === "done" ? (
          <div className="relative flex flex-col items-center gap-5 bg-night px-6 py-12 text-center">
            {closeButton}
            <span className="flex size-14 items-center justify-center rounded-full bg-lime text-night">
              <CheckIcon />
            </span>
            <DialogHeader className="items-center gap-3">
              <DialogTitle className="font-display text-2xl !text-white">You are on the waitlist</DialogTitle>
              <DialogDescription className="text-base text-ice">
                We will email {values.email.trim()} when our agents launch, with your 1 month free trial.
              </DialogDescription>
            </DialogHeader>
            <Button variant="cta-white" size="cta" onClick={() => handleOpenChange(false)}>Done</Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            {/* Honeypot: hidden from people and screen readers; bots that fill it are ignored. */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
              <label>
                Company
                <input ref={honeypot} type="text" name="company" tabIndex={-1} autoComplete="off" defaultValue="" />
              </label>
            </div>
            {siteKey && (
              <Turnstile
                ref={turnstile}
                siteKey={siteKey}
                options={{ size: "invisible" }}
                onSuccess={setToken}
                onExpire={() => setToken("")}
                onError={() => setToken("")}
              />
            )}
            <DialogHeader className="relative gap-3 bg-night px-6 pt-5 pb-4">
              {closeButton}
              <div className="flex items-center gap-3 pr-10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/wisentry-logo-white.svg" alt="" className="h-6 w-auto" />
                <Badge className="bg-lime text-night">1 month free</Badge>
              </div>
              <DialogTitle className="font-display text-2xl leading-tight !text-white">
                Join the Wisentry waitlist
              </DialogTitle>
              <DialogDescription className="text-ice">
                Get early access when our agents launch. Tell us about your business or idea.
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            <FieldGroup className="gap-4">
              <Field data-invalid={invalid("email") || undefined}>
                <FieldLabel htmlFor="wl-email">Email</FieldLabel>
                <Input
                  id="wl-email"
                  className="h-10"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={values.email}
                  aria-invalid={invalid("email")}
                  onChange={(e) => set("email", e.target.value)}
                />
                <FieldError>{errors.email}</FieldError>
              </Field>

              <Field>
                <FieldLabel id="wl-mode-label">What are you working on?</FieldLabel>
                <ToggleGroup
                  variant="outline"
                  className="w-full"
                  aria-labelledby="wl-mode-label"
                  value={[values.mode]}
                  onValueChange={(v) => v[0] && setMode(v[0] as WaitlistMode)}
                >
                  <ToggleGroupItem value="business" className="h-10 flex-1 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-azure-hover">I have a business</ToggleGroupItem>
                  <ToggleGroupItem value="idea" className="h-10 flex-1 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-azure-hover">I have an idea</ToggleGroupItem>
                </ToggleGroup>
              </Field>

              {shows("url") && (
                <Field data-invalid={invalid("url") || undefined}>
                  <FieldLabel htmlFor="wl-url">Business website</FieldLabel>
                  <Input
                  className="h-10"
                    id="wl-url"
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    placeholder="https://yourstartup.com"
                    value={values.url}
                    aria-invalid={invalid("url")}
                    onChange={(e) => set("url", e.target.value)}
                  />
                  <FieldError>{errors.url}</FieldError>
                </Field>
              )}

              {shows("idea") && (
                <>
                  <Field data-invalid={invalid("idea") || undefined}>
                    <div className="flex items-baseline justify-between gap-2">
                      <FieldLabel htmlFor="wl-idea">Describe your idea</FieldLabel>
                      <span className="text-xs text-muted-foreground">
                        {values.idea.length} / {IDEA_MAX_LENGTH}
                      </span>
                    </div>
                    <Textarea
                      id="wl-idea"
                      rows={3}
                      maxLength={IDEA_MAX_LENGTH}
                      className="field-sizing-fixed h-[4.5rem] resize-none overflow-y-auto"
                      placeholder="What are you building and what problem does it solve?"
                      value={values.idea}
                      aria-invalid={invalid("idea")}
                      onChange={(e) => set("idea", e.target.value)}
                    />
                    <FieldError>{errors.idea}</FieldError>
                  </Field>
                  <Field data-invalid={invalid("audience") || undefined}>
                    <FieldLabel htmlFor="wl-audience">Who is it for?</FieldLabel>
                    <Input
                  className="h-10"
                      id="wl-audience"
                      placeholder="For example, busy parents who want to eat healthier"
                      value={values.audience}
                      aria-invalid={invalid("audience")}
                      onChange={(e) => set("audience", e.target.value)}
                    />
                    <FieldError>{errors.audience}</FieldError>
                  </Field>
                </>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                field="country"
                label="Main country"
                placeholder="Choose a country"
                options={COUNTRIES}
                value={values.country}
                error={errors.country}
                onChange={(v) => set("country", v)}
              />
              {shows("model") && (
              <SelectField
                field="model"
                label="Business model"
                placeholder="How you make money"
                options={WAITLIST_MODELS}
                value={values.model}
                error={errors.model}
                onChange={(v) => set("model", v)}
              />
              )}
              {shows("stage") && (
              <SelectField
                field="stage"
                label="Stage"
                placeholder="Where you are today"
                options={WAITLIST_STAGES}
                value={values.stage}
                error={errors.stage}
                onChange={(v) => set("stage", v)}
              />
              )}
              </div>
            </FieldGroup>
            </div>
            <DialogFooter className="mx-0 mb-0 flex-col gap-3 rounded-none border-line bg-mist px-6 py-3 sm:flex-col">
              {status === "failed" && (
                <FieldError>{FAIL_MESSAGE[failure]}</FieldError>
              )}
              <Button type="submit" variant="cta" size="cta" className="w-full" disabled={status === "sending"}>
                {status === "sending" && <Loader2Icon data-icon="inline-start" className="animate-spin" />}
                {status === "sending" ? "Joining" : "Join the waitlist"}
              </Button>
              <FieldDescription className="text-center text-xs">
                No payment needed. We only use your details to contact you about early access.
              </FieldDescription>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
