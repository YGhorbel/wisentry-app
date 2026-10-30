"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { KINDS, type Kind } from "./feed-data";

export function Arrow() {
  return (
    <svg className="pf-arrow" width="26" height="31" viewBox="0 0 26 31" fill="none" aria-hidden="true">
      <path fill="var(--k)" stroke="#fff" strokeWidth="2" strokeLinecap="square" fillRule="evenodd" d="M21.993 14.425 2.549 2.935l4.444 23.108 4.653-10.002z" />
    </svg>
  );
}

/** Three small agents that work the feed next to the visitor, one per evidence type, like players in a shared document. */
const AGENTS: { name: string; kind: Kind }[] = [
  { name: "Scout", kind: "o" },
  { name: "Analyst", kind: "i" },
  { name: "Tester", kind: "h" },
];

type Run = { el: HTMLElement; kind: Kind; x: number; y: number; target: HTMLElement | null; until: number };

/** Each agent glides to a post of its own kind, outlines it, says what it read, then moves on. The loop is one
 *  requestAnimationFrame that only runs while the feed is on screen and the tab is visible, and reads at most three
 *  rectangles per frame. Under reduced motion the agents are not shown. */
export function FeedAgents() {
  const root = useRef<HTMLDivElement>(null);
  const [say, setSay] = useState<string[]>(["", "", ""]);

  useEffect(() => {
    const box = root.current;
    const stage = box?.parentElement;
    if (!box || !stage || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const runs: Run[] = Array.from(box.querySelectorAll<HTMLElement>(".pf-agent")).map((el, i) => ({
      el, kind: AGENTS[i].kind, x: 0, y: 0, target: null, until: 0,
    }));
    const taken = new Set<HTMLElement>();
    let raf = 0;
    let onScreen = false;

    const release = (r: Run, i: number) => {
      if (r.target) { r.target.classList.remove("pf-agent-on"); taken.delete(r.target); }
      r.target = null;
      r.el.removeAttribute("data-busy");
      setSay((s) => s.map((v, j) => (j === i ? "" : v)));
    };

    const pick = (r: Run, i: number, now: number, sr: DOMRect) => {
      const top = Math.max(sr.top, 0) + 70;
      const bottom = Math.min(sr.bottom, window.innerHeight) - 70;
      const left = sr.left + sr.width * 0.14;
      const right = sr.right - sr.width * 0.14;
      const pool = Array.from(stage.querySelectorAll<HTMLElement>(`.pf-hit[data-k="${r.kind}"]`)).filter((h) => {
        if (taken.has(h) || h.classList.contains("pf-hot")) return false;
        const b = h.getBoundingClientRect();
        const cx = b.left + b.width / 2;
        const cy = b.top + b.height / 2;
        return cx > left && cx < right && cy > top && cy < bottom;
      });
      const next = pool[Math.floor(Math.random() * pool.length)];
      if (!next) { r.until = now + 800; return; }
      r.target = next;
      r.until = now + 2600 + Math.random() * 1400;
      taken.add(next);
      next.style.setProperty("--ak", KINDS[r.kind].color);
      next.classList.add("pf-agent-on");
      r.el.setAttribute("data-busy", "");
      setSay((s) => s.map((v, j) => (j === i ? next.dataset.t ?? "" : v)));
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (stage.closest(".pf[data-paused]")) return; // the feed's pause button holds the agents where they are
      const sr = stage.getBoundingClientRect();
      runs.forEach((r, i) => {
        if (r.el.offsetParent === null) return; // hidden on narrow screens
        if (r.target && (now > r.until || !r.target.isConnected || r.target.classList.contains("pf-hot"))) release(r, i);
        if (!r.target && now > r.until) pick(r, i, now, sr);
        if (!r.target) return;
        const b = r.target.getBoundingClientRect();
        const tx = b.left + b.width * 0.62 - sr.left;
        const ty = b.top + b.height * 0.45 - sr.top;
        if (r.x === 0 && r.y === 0) { r.x = tx; r.y = ty + 160; } // first appearance rises into place
        r.x += (tx - r.x) * 0.07;
        r.y += (ty - r.y) * 0.07;
        r.el.style.transform = `translate3d(${r.x}px, ${r.y}px, 0)`;
        r.el.toggleAttribute("data-flip", r.x > sr.width - 190);
      });
    };

    const sync = () => {
      const run = onScreen && !document.hidden;
      if (run && !raf) raf = requestAnimationFrame(tick);
      if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }, { threshold: 0.1 });
    io.observe(stage);
    document.addEventListener("visibilitychange", sync);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      cancelAnimationFrame(raf);
      runs.forEach((r) => r.target?.classList.remove("pf-agent-on"));
    };
  }, []);

  return (
    <div className="pf-agents" ref={root} aria-hidden="true">
      {AGENTS.map((a, i) => (
        <div key={a.name} className="pf-agent" style={{ "--k": KINDS[a.kind].color } as CSSProperties}>
          <Arrow />
          <div className="pf-atag">
            <b>{a.name}</b>
            {say[i] && <span key={say[i]}>{say[i]}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
