"use client";

import { useEffect, useState, type CSSProperties, type RefObject } from "react";

type Props = {
  containerRef: RefObject<HTMLElement | null>;
  fromRef: RefObject<HTMLElement | null>;
  toRef: RefObject<HTMLElement | null>;
  /** Sideways bend as a fraction of the line's length (0 = straight). Positive bends the same rotational way for every beam,
   *  so beams that fan in from different angles curve like a pinwheel and do not cross. */
  curvature?: number;
  /** Flow from `to` back to `from`. */
  reverse?: boolean;
  /** Seconds per pass, and seconds before the first pass. */
  duration?: number;
  delay?: number;
  color?: string;
  pathColor?: string;
  pathWidth?: number;
  className?: string;
  style?: CSSProperties;
};

/** Centre of `el` inside `container`, from layout offsets. Unlike getBoundingClientRect this ignores transforms, so beams
 *  stay anchored while their nodes animate in. Returns null when the offset chain does not reach the container. */
function centerIn(el: HTMLElement, container: HTMLElement) {
  let x = el.offsetWidth / 2, y = el.offsetHeight / 2;
  let n: HTMLElement | null = el;
  while (n && n !== container) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return n === container ? { x, y } : null;
}

/** A faint line between two elements with a short coloured pulse travelling along it.
 *  Pure SVG + CSS (see `.lp-beam-run`), so there is no animation library to ship. Geometry is re-measured on resize. */
export function AnimatedBeam({
  containerRef, fromRef, toRef, curvature = 0, reverse = false, duration = 3.2, delay = 0,
  color = "#5AA2FF", pathColor = "rgba(188,214,255,.16)", pathWidth = 2, className = "", style,
}: Props) {
  const [geo, setGeo] = useState<{ d: string; w: number; h: number } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const update = () => {
      const a = fromRef.current, b = toRef.current;
      if (!a || !b) return;
      const c = container.getBoundingClientRect(), ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
      const from = centerIn(a, container), to = centerIn(b, container);
      const sx = from?.x ?? ar.left - c.left + ar.width / 2, sy = from?.y ?? ar.top - c.top + ar.height / 2;
      const ex = to?.x ?? br.left - c.left + br.width / 2, ey = to?.y ?? br.top - c.top + br.height / 2;
      const dx = ex - sx, dy = ey - sy;
      const cx = (sx + ex) / 2 + dy * curvature, cy = (sy + ey) / 2 - dx * curvature; // control point pushed perpendicular to the line
      setGeo({ d: `M ${sx},${sy} Q ${cx},${cy} ${ex},${ey}`, w: container.offsetWidth || c.width, h: container.offsetHeight || c.height }); // layout size: the page scales this panel on scroll, which would shrink getBoundingClientRect
    };
    update();
    // Layout can settle after mount (web fonts, scrollbars, late CSS), so measure again then as well as on resize.
    const frame = requestAnimationFrame(update);
    document.fonts?.ready.then(update);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    ro?.observe(container);
    window.addEventListener("resize", update);
    window.addEventListener("load", update);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("load", update);
    };
  }, [containerRef, fromRef, toRef, curvature]);

  if (!geo) return null;
  return (
    <svg className={`lp-beam ${className}`} style={style} width={geo.w} height={geo.h} viewBox={`0 0 ${geo.w} ${geo.h}`} fill="none" aria-hidden="true">
      <path className="lp-beam-base" d={geo.d} pathLength={100} stroke={pathColor} strokeWidth={pathWidth} strokeLinecap="round" />
      <path
        className="lp-beam-run"
        d={geo.d}
        pathLength={100}
        stroke={color}
        strokeWidth={pathWidth + 1}
        strokeLinecap="round"
        style={{ animationDuration: `${duration}s`, animationDelay: `${delay}s`, animationDirection: reverse ? "reverse" : "normal", filter: `drop-shadow(0 0 5px ${color})` }}
      />
    </svg>
  );
}
