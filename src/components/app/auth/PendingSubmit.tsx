"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  /** Shown, and announced, from the submit until the next page loads. */
  pendingLabel: string;
  className?: string;
};

/**
 * The submit button of a plain HTML form that posts to a route handler. It listens for its form's submit, turns busy
 * and blocks a second submit. Nothing is disabled: a disabled field would drop out of the posted form. A page restored
 * from the back-forward cache is ready again.
 */
export function PendingSubmit({ label, pendingLabel, className }: Props) {
  const ref = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const onSubmit = (e: SubmitEvent) => {
      if (pendingRef.current) {
        e.preventDefault();
        return;
      }
      pendingRef.current = true;
      setPending(true);
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      pendingRef.current = false;
      setPending(false);
    };
    form.addEventListener("submit", onSubmit);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      form.removeEventListener("submit", onSubmit);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return (
    <>
      <Button
        ref={ref}
        type="submit"
        aria-busy={pending || undefined}
        aria-disabled={pending || undefined}
        className={cn("min-h-11 w-full text-base aria-disabled:cursor-progress aria-disabled:opacity-80", className)}
      >
        {pending ? pendingLabel : label}
      </Button>
      <span aria-live="polite" className="sr-only">
        {pending ? pendingLabel : ""}
      </span>
    </>
  );
}
