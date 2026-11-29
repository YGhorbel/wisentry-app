import { z } from "zod";

/** An absolute http or https URL. Anything else (javascript:, data:, mailto:, relative, malformed) is refused. */
const HttpUrl = z.string().trim().min(1).refine((raw) => {
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
});

/** A bare hostname such as `byrdie.com`: labels of letters, digits and hyphens, with at least one dot. */
const Hostname = z.string().trim().toLowerCase().regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/);

/** The URL to put in an `href`, or null when it must render as plain text. */
export function safeHref(raw: string | null | undefined): string | null {
  const parsed = HttpUrl.safeParse(raw);
  return parsed.success ? new URL(parsed.data).href : null;
}

export type CitationLike = { url?: string | null; domain: string };

/**
 * The link for an answer citation: its own URL when it has one, otherwise the cited domain's home page.
 * A citation whose URL is not http or https gets no link, even when its domain would make one.
 */
export function citationHref(c: CitationLike): string | null {
  if (c.url != null && c.url !== "") return safeHref(c.url);
  const host = Hostname.safeParse(c.domain);
  return host.success ? safeHref(`https://${host.data}`) : null;
}

/** rel and target for every link that leaves the app to a cited page. */
export const EXTERNAL_LINK = { target: "_blank", rel: "noopener noreferrer nofollow" } as const;
