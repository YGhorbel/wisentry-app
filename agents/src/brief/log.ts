/** Failure log line: step and error class/code only. Never page text, Brief values, URLs or raw error messages (they can echo content). */
export function logFailure(step: string, err: unknown, opts: { detail?: boolean } = {}): string {
  const errClass = errName(err);
  const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code).slice(0, 40) : undefined;
  const line: Record<string, unknown> = { level: "warn", step, errClass, code };
  if (opts.detail) {
    // Where the error carries a cause (a failed workflow step), name that too: the wrapper alone says nothing.
    const cause = err && typeof err === "object" && "cause" in err ? (err as { cause: unknown }).cause : undefined;
    if (cause !== undefined) line.causeClass = errName(cause);
    line.msg = safeErrorMessage(cause ?? err);
  }
  console.warn(JSON.stringify(line));
  return errClass;
}

function errName(err: unknown): string {
  if (err instanceof Error) return err.constructor.name === "Error" && err.name && err.name !== "Error" ? err.name.slice(0, 40) : err.constructor.name;
  if (err && typeof err === "object" && typeof (err as { name?: unknown }).name === "string") return String((err as { name: string }).name).slice(0, 40);
  return typeof err;
}

const MAX_MSG = 160;

/**
 * An error message fit for a log line: quoted text, emails, URLs, JSON blobs and long digit runs are replaced, only the first
 * line is kept, and it is capped. Zod errors become `path: code` pairs, never values. Undefined when there is nothing safe to say.
 */
export function safeErrorMessage(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const issues = (err as { issues?: unknown }).issues;
  if (Array.isArray(issues)) {
    const parts = issues.slice(0, 4).map((i: { path?: unknown; code?: unknown }) =>
      `${Array.isArray(i?.path) ? i.path.filter((p) => typeof p === "number" || /^[A-Za-z_]\w{0,39}$/.test(String(p))).join(".") : "?"}: ${String(i?.code ?? "?").slice(0, 30)}`);
    return cap(`invalid ${parts.join(", ")}`);
  }
  const raw = (err as { message?: unknown }).message;
  if (typeof raw !== "string") return undefined;
  const msg = raw.split("\n")[0]
    .replace(/"[^"]*"?|'[^']*'?|`[^`]*`?/g, "<q>")
    .replace(/\S+@\S+/g, "<email>")
    .replace(/\b(?:https?|ftp):\/\/\S+|\bwww\.\S+/gi, "<url>")
    .replace(/\{.*\}|\[.*\]/g, "<obj>")
    .replace(/\d{6,}/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return msg ? cap(msg) : undefined;
}

const cap = (s: string) => (s.length > MAX_MSG ? `${s.slice(0, MAX_MSG - 1)}…` : s);
