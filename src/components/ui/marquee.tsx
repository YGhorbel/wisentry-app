import type { CSSProperties, ReactNode } from "react";

/** A vertical looping column. The children are rendered twice and the track slides by exactly half its height, so the
 *  loop has no seam. The copy is aria-hidden. CSS only (see `.pf-*` in feed.css): it pauses on hover and stops under
 *  `prefers-reduced-motion`. */
export function Marquee({ children, reverse = false, duration = 60 }: { children: ReactNode; reverse?: boolean; duration?: number }) {
  return (
    <div className="pf-col" style={{ "--dur": `${duration}s` } as CSSProperties} data-reverse={reverse ? "" : undefined}>
      <div className="pf-track">
        <div className="pf-set">{children}</div>
        <div className="pf-set" aria-hidden="true">{children}</div>
      </div>
    </div>
  );
}
