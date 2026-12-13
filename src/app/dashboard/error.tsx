"use client";

import { AppError } from "@/components/app/states";

/** Segment error boundary. Never prints the error text: it can carry user data. */
export default function DashboardError({ retry }: { error: unknown; retry: () => void }) {
  return <AppError message="The board could not load. Your data is safe." retry={() => retry()} />;
}
