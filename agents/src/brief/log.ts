/** Failure log line: step and error class/code only. Never page text, Brief values, URLs or error messages (they can echo content). */
export function logFailure(step: string, err: unknown): string {
  const errClass = err instanceof Error ? err.constructor.name : typeof err;
  const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code).slice(0, 40) : undefined;
  console.warn(JSON.stringify({ level: "warn", step, errClass, code }));
  return errClass;
}
