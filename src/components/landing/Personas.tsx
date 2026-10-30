"use client";

import { useEffect, useRef, useState } from "react";
import { FaUser } from "react-icons/fa6";
import { Highlight } from "./Sources";
import { CtaLink } from "./CtaLink";
import { IMG } from "./feed-data";
import { renderWithWordmark } from "./Wordmark";
import "./personas.css";

// Illustrative only: invented people, labelled as samples. Last item sits at the front of the stack.
const PERSONAS = [
  { name: "Ana", age: 41, role: "Pet care founder", img: IMG.ana, bio: "Runs a small shop selling dog treats and natural chews." },
  { name: "Noah", age: 34, role: "Fitness founder", img: IMG.noah, bio: "Building a running-shoe subscription for new runners." },
  { name: "Maya", age: 29, role: "Skincare founder", img: IMG.maya, bio: "Launching a gentle serum line for sensitive skin, priced to beat the drugstore shelf." },
];

const STEP = 2000;

/** "Who it's for": the audience in words on the left, a stack of sample personas on the right.
 *  The cards take turns lifting every 2 s; it pauses on real hover, on a tap (tap again to resume) and off-screen, and stays still under reduced motion. */
export function Personas() {
  const stack = useRef<HTMLUListElement>(null);
  const [on, setOn] = useState(0);
  const [seen, setSeen] = useState(false);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const el = stack.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([en]) => setSeen(en.isIntersecting), { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!seen || held || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setOn((x) => (x + 1) % PERSONAS.length), STEP);
    return () => clearInterval(t);
  }, [seen, held]);

  return (
    <section className="lp-section lp-bg-mist" id="who-its-for" aria-labelledby="personas-title">
      <div className="container pe-grid">
        <div className="pe-copy lp-rise">
          <p className="lp-eyebrow">Who it&apos;s for</p>
          <h2 id="personas-title">Built for <Highlight word="B2C" color="var(--azure)" /> founders.</h2>
          <p className="pe-lead">
            {renderWithWordmark("If you sell to everyday people, Wisentry is your solution. Pick the kind of customer you serve and see the questions we would start with.", "light")}
          </p>
          <div className="pe-join">
            <span className="pe-avs" aria-hidden="true">
              <span className="pe-ph pe-ph-1"><FaUser /></span>
              <span className="pe-ph pe-ph-2"><FaUser /></span>
              <span className="pe-ph pe-ph-3"><FaUser /></span>
              <span className="pe-ph pe-ph-4"><FaUser /></span>
              <span className="pe-ph pe-ph-n">+67</span>
            </span>
            <span className="pe-join-t">{renderWithWordmark("Using Wisentry", "light")}</span>
          </div>
          <CtaLink className="lp-btn lp-btn-primary">Join them</CtaLink>
        </div>
        <ul className="pe-stack lp-rise" aria-label="Sample personas" ref={stack} onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onPointerDown={(e) => e.pointerType !== "mouse" && setHeld((h) => !h)}>
          {PERSONAS.map((p, i) => (
            <li className={`pe-card${seen && !held && i === on ? " pe-on" : ""}`} key={p.name}>
              <div className="pe-head">
                {/* Remote sample portrait (same set as the platform feed): plain <img>, no referrer, decorative. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="pe-av" src={p.img} alt="" width={28} height={28} loading="lazy" referrerPolicy="no-referrer" />
                <span className="pe-title">{p.name}, {p.age} · {p.role}</span>
              </div>
              <p className="pe-q">{p.bio}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
