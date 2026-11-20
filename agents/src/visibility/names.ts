export const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "x";

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** "https://www.lumen.example/x" or "lumen.example" gives "lumen.example"; a plain name gives undefined. */
export function hostFrom(input: string): string | undefined {
  const t = input.trim();
  if (!t || /\s/.test(t)) return undefined;
  try {
    const h = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^www\./, "");
    return HOST.test(h) ? h : undefined;
  } catch {
    return undefined;
  }
}
