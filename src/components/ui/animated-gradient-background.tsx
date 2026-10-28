"use client";

import { useEffect, useRef } from "react";

interface AnimatedGradientBackgroundProps {
  /** Starting size of the gradient, in percent. */
  startingGap?: number;
  breathing?: boolean;
  /** Brand colours, centre to edge. */
  gradientColors?: string[];
  gradientStops?: number[];
  /** Radians added per frame. */
  animationSpeed?: number;
  /** How far the gradient grows and shrinks, in percent. */
  breathingRange?: number;
  topOffset?: number;
  className?: string;
}

// Night, Ink, deep azure, azure, violet, pink: the brand gradient, dark to vivid.
const BRAND_COLORS = ["#06122E", "#0C1E4A", "#0747B8", "#0A6CFF", "#7C3AED", "#DB2777"];
const BRAND_STOPS = [34, 48, 60, 72, 86, 100];

/** Radial gradient that slowly breathes. Updates a CSS variable per frame, so React never re-renders. */
export default function AnimatedGradientBackground({
  startingGap = 125,
  breathing = true,
  gradientColors = BRAND_COLORS,
  gradientStops = BRAND_STOPS,
  animationSpeed = 0.012,
  breathingRange = 8,
  topOffset = 0,
  className = "",
}: AnimatedGradientBackgroundProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stops = gradientColors.map((c, i) => `${c} ${gradientStops[i]}%`).join(", ");
    const paint = (width: number) => {
      el.style.background = `radial-gradient(${width}% ${width + topOffset}% at 50% 14%, ${stops})`;
    };
    paint(startingGap);
    if (!breathing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    let phase = 0;
    const tick = () => {
      phase += animationSpeed;
      paint(startingGap + Math.sin(phase) * breathingRange);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [startingGap, breathing, gradientColors, gradientStops, animationSpeed, breathingRange, topOffset]);

  return <div ref={ref} aria-hidden="true" className={className} />;
}
