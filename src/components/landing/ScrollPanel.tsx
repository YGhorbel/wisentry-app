"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Groups the page sections into one panel that rises over the fixed hero gradient.
 * It starts shrunk with round corners, then grows to full width and squares its corners as it reaches the top.
 */
export function ScrollPanel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const wrap = wrapRef.current;
    if (!el || !wrap) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      frame = 0;
      const vh = window.innerHeight;
      // Hero text fades out and drifts up over the first ~55% of a screen of scrolling.
      const f = Math.min(1, Math.max(0, window.scrollY / (vh * 0.55)));
      root.style.setProperty("--hero-fade", (1 - f).toFixed(3));
      root.style.setProperty("--hero-shift", `${(-48 * f).toFixed(1)}px`);
      const p = Math.min(1, Math.max(0, (vh - wrap.getBoundingClientRect().top) / (vh * 0.7)));
      el.style.setProperty("--ty", `${(64 * (1 - p)).toFixed(1)}px`);
      el.style.setProperty("--sc", (0.86 + 0.14 * p).toFixed(4));
      el.style.setProperty("--rad", `${(32 * (1 - p)).toFixed(1)}px`);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      root.style.removeProperty("--hero-fade");
      root.style.removeProperty("--hero-shift");
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="lp-panel-wrap" ref={wrapRef}>
      <div className="lp-panel" ref={ref}>
        {children}
      </div>
    </div>
  );
}
