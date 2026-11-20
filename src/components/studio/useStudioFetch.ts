"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { PluginRowSchema, ScheduleRowSchema, type PluginRow, type ScheduleRow } from "@/lib/studio";

/** `.strict()`: a row with an extra field (a key, a path) is rejected, never shown. */
const BODIES = {
  plugins: z.object({ rows: z.array(PluginRowSchema.strict()) }),
  scheduled: z.object({ rows: z.array(ScheduleRowSchema.strict()) }),
} as const;
const PATHS = { plugins: "/api/studio/plugins", scheduled: "/api/studio/schedules" } as const;

export type StudioKind = keyof typeof PATHS;
export type StudioRows<K extends StudioKind> = K extends "plugins" ? PluginRow[] : ScheduleRow[];
export type StudioFetchState<K extends StudioKind> =
  | { status: "loading" }
  | { status: "ready"; rows: StudioRows<K> }
  | { status: "error"; message: string; retryable: boolean };

const GENERIC = "Studio could not load this. Try again.";
const MESSAGES: Record<number, { message: string; retryable: boolean }> = {
  404: { message: "Studio only runs in development for now.", retryable: false },
  503: { message: "The agents server is not configured.", retryable: false },
  429: { message: "Too many requests. Wait a moment.", retryable: true },
};

/** Reads one gateway list (ST3b). Never exposes a raw status or body: every failure maps to a fixed sentence. */
export function useStudioFetch<K extends StudioKind>(kind: K, enabled: boolean) {
  const [state, setState] = useState<StudioFetchState<K>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    (async () => {
      try {
        const res = await fetch(PATHS[kind], { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return setState({ status: "error", ...(MESSAGES[res.status] ?? { message: GENERIC, retryable: true }) });
        const parsed = BODIES[kind].safeParse(await res.json().catch(() => null));
        if (!parsed.success) return setState({ status: "error", message: GENERIC, retryable: true });
        setState({ status: "ready", rows: parsed.data.rows as StudioRows<K> });
      } catch {
        if (!ctl.signal.aborted) setState({ status: "error", message: GENERIC, retryable: true });
      }
    })();
    return () => ctl.abort();
  }, [kind, enabled, attempt]);

  return { state, retry };
}
