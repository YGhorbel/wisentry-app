"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Arrow, FeedAgents } from "./FeedAgents";
import { KINDS, type Kind } from "./feed-data";

/** The feed's stage, with a custom cursor. Over a post, the cursor takes that post's evidence colour, the post gets a
 *  scan outline, and the tag types out what Wisentry would read from it ("collecting" it into a running count).
 *  Mouse only: touch and pen see the plain feed. The pointer position drives a transform directly, so moving it never re-renders. */
export function FeedCursor({ children, total }: { children: ReactNode; total: number }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const hot = useRef<HTMLElement | null>(null);
  const seen = useRef(new Set<string>());
  const [hit, setHit] = useState<{ k: Kind; t: string } | null>(null);
  const [count, setCount] = useState(0);
  const [typing, setTyping] = useState({ t: "", n: 0 });
  // Pause control for the scrolling wall and its agents (WCAG 2.2.2). Flags the `.pf` wrapper; CSS and FeedAgents read it.
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    stage.current?.parentElement?.toggleAttribute("data-paused", paused);
  }, [paused]);

  // Hide the native cursor only when a mouse is present (set from the effect so no-JS keeps the normal cursor).
  useEffect(() => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) stage.current?.setAttribute("data-live", "");
  }, []);

  // Type the insight out, one character per tick (all at once under reduced motion).
  useEffect(() => {
    if (!hit) return;
    const step = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 999 : 1;
    const id = window.setInterval(() => setTyping((p) => ({ t: hit.t, n: (p.t === hit.t ? p.n : 0) + step })), 16);
    return () => window.clearInterval(id);
  }, [hit]);

  const release = () => {
    hot.current?.classList.remove("pf-hot");
    hot.current = null;
  };

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !stage.current || !cursor.current) return;
    const r = stage.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    cursor.current.style.transform = `translate3d(${x}px, ${e.clientY - r.top}px, 0)`;
    cursor.current.toggleAttribute("data-flip", x > r.width - 300);
    cursor.current.setAttribute("data-on", "");

    const el = (e.target as Element).closest<HTMLElement>(".pf-hit");
    if (el === hot.current) return;
    release();
    if (!el) { setHit(null); return; }
    const k = el.dataset.k as Kind;
    const t = el.dataset.t ?? "";
    hot.current = el;
    el.style.setProperty("--k", KINDS[k].color);
    el.classList.add("pf-hot");
    setHit({ k, t });
    if (!seen.current.has(t)) {
      seen.current.add(t);
      setCount(seen.current.size);
    }
  };

  const leave = () => {
    release();
    setHit(null);
    cursor.current?.removeAttribute("data-on");
  };

  const color = hit ? KINDS[hit.k].color : KINDS.o.color;
  const typed = hit ? hit.t.slice(0, typing.t === hit.t ? typing.n : 0) : "";

  return (
    <>
    <div className="pf-stage" ref={stage} onPointerMove={move} onPointerEnter={move} onPointerLeave={leave} aria-hidden="true">
      {children}
      <FeedAgents />
      <div className="pf-cursor" ref={cursor} style={{ "--k": color } as CSSProperties}>
        <Arrow />
        {hit ? (
          <div className="pf-ctag">
            <span className="pf-ck"><i />{KINDS[hit.k].label}</span>
            <span className="pf-ct">{typed}<b /></span>
            <span className="pf-cc">{count}/{total} collected</span>
          </div>
        ) : (
          <div className="pf-ctag pf-ctag-idle"><span className="pf-ct">Hover a post · {count}/{total} collected</span></div>
        )}
      </div>
    </div>
    <button type="button" className="pf-pause" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        {paused ? <path d="M4 2.5v11l9-5.5z" /> : <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" />}
      </svg>
      {paused ? "Play feed" : "Pause feed"}
    </button>
    </>
  );
}
