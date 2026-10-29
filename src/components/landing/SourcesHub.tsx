"use client";

import Image from "next/image";
import { forwardRef, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { AnimatedBeam } from "@/components/ui/animated-beam";
import { GRID_ICONS } from "./grid-icons";

const iconOf = (name: string) => GRID_ICONS.find((i) => i.name === name) as (typeof GRID_ICONS)[number];

type NodeProps = { className?: string; style?: CSSProperties; children?: ReactNode };
const Node = forwardRef<HTMLDivElement, NodeProps>(({ className = "", style, children }, ref) => (
  <div ref={ref} className={`lp-node ${className}`} style={style}>
    {children}
  </div>
));
Node.displayName = "Node";

/** Channels scattered around the Wisentry symbol. x/y are percentages of the hub, `size` is the circle's diameter in px,
 *  and `color` is the brand colour, darkened where the grid's version is too pale for a white circle (X, TikTok).
 *  Channels sit at evenly spaced angles around the symbol (with small jitter in angle and distance) and every beam bends
 *  the same way, so the curves form a pinwheel and cannot cross. */
const SOURCES = [
  { name: "Reddit", x: 55, y: 9, size: 52, color: "#FF4500" },
  { name: "X", x: 77, y: 13, size: 44, color: "#0F1419" },
  { name: "Instagram", x: 86, y: 40, size: 56, color: "#E4405F" },
  { name: "Facebook", x: 84, y: 56, size: 46, color: "#1877F2" },
  { name: "Discord", x: 85, y: 72, size: 52, color: "#5865F2" },
  { name: "YouTube", x: 69, y: 83, size: 44, color: "#FF0000" },
  { name: "TikTok", x: 43, y: 80, size: 56, color: "#111111" },
  { name: "LinkedIn", x: 18, y: 87, size: 46, color: "#0A66C2" },
  { name: "WhatsApp", x: 17, y: 55, size: 52, color: "#25D366" },
  { name: "Hacker News", x: 16, y: 38, size: 44, color: "#FF6600" },
  { name: "Telegram", x: 16, y: 23, size: 56, color: "#26A5E4" },
  { name: "Slack", x: 32, y: 10, size: 46, color: "#611F69" },
];

/** The channels where audiences talk, flowing into the Wisentry symbol. Circles and beams sit directly on the page;
 *  beams are pure SVG + CSS. */
export function SourcesHub() {
  const containerRef = useRef<HTMLDivElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  // Stable ref objects, one per channel, so the beams do not re-measure on every render.
  const nodeRefs = useMemo(
    () => Object.fromEntries(SOURCES.map((s) => [s.name, { current: null } as { current: HTMLDivElement | null }])),
    [],
  );

  // Scroll choreography: `data-in` is set once, the first time the hub is mostly on screen, and plays the entrance.
  // `data-live` follows visibility, so the looping pulses only run while the hub can be seen.
  const [seen, setSeen] = useState(false);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") { setSeen(true); setLive(true); return; }
    const io = new IntersectionObserver(
      ([e]) => {
        setLive(e.isIntersecting);
        if (e.isIntersecting && e.intersectionRatio >= 0.3) setSeen(true);
      },
      { threshold: [0, 0.3] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      className="lp-hub"
      data-in={seen ? "" : undefined}
      data-live={live ? "" : undefined}
      ref={containerRef}
      role="img"
      aria-label={`Wisentry reads public conversations on ${SOURCES.map((s) => s.name).join(", ")} and turns them into one brief.`}
    >
      {SOURCES.map((s, i) => {
        const { Icon } = iconOf(s.name);
        return (
          <Node
            key={s.name}
            ref={(el) => { nodeRefs[s.name].current = el; }}
            style={{ "--x": s.x, "--y": s.y, "--i": i, "--s": s.size, color: s.color } as CSSProperties}
          >
            <Icon size={Math.round(s.size * 0.46)} />
          </Node>
        );
      })}
      <Node ref={coreRef} className="lp-node-core" style={{ "--x": 50, "--y": 50 } as CSSProperties}>
        <Image src="/brand/wisentry-symbol-azure.svg" alt="" width={48} height={48} unoptimized />
      </Node>
      {SOURCES.map((s, i) => (
        <AnimatedBeam
          key={s.name}
          containerRef={containerRef}
          fromRef={nodeRefs[s.name] as RefObject<HTMLElement | null>}
          toRef={coreRef}
          curvature={0.22}
          color={s.color}
          pathColor="rgba(0,41,122,.14)"
          delay={i * 0.3}
          style={{ "--i": i } as CSSProperties}
        />
      ))}
    </div>
  );
}
