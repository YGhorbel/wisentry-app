"use client";

import { useEffect } from "react";

/** Fades `.lp-rise` blocks in as they scroll into view (and flags `.lp-hl-group` for the highlight fallback). Content stays visible without JS or with reduced motion. */
export function RevealObserver() {
  useEffect(() => {
    const root = document.querySelector(".lp-root");
    const items = Array.from(document.querySelectorAll(".lp-rise, .lp-hl-group"));
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!root || reduced || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add("lp-in");
            io.unobserve(en.target);
          }
        }
      },
      { threshold: 0.12 },
    );
    items.forEach((el) => io.observe(el));
    root.classList.add("lp-js");
    return () => {
      io.disconnect();
      root.classList.remove("lp-js");
    };
  }, []);
  return null;
}
