"use client";

import { AppError } from "@/components/app/states";

/** Studio error boundary. Renders inside the Studio shell. Never prints the error text: it can carry user data. */
export default function StudioError({ retry }: { error: unknown; retry: () => void }) {
  return <AppError message="This page could not load. Your work is safe." retry={() => retry()} />;
}
