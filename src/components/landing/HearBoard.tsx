"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

type Group = "price" | "trust" | "other";

const GROUPS = [
  { id: "price" as Group, title: "Pricey" },
  { id: "trust" as Group, title: "Unsure" },
  { id: "other" as Group, title: "Cheaper" },
];

// Illustrative only: invented customers and comments, in the order they are read.
const QUOTES: { g: Group; who: string; full: string; short: string }[] = [
  { g: "other", who: "Maya", full: "A drugstore serum works fine for me.", short: "Store" },
  { g: "price", who: "Dan", full: "Love it, but it is too pricey.", short: "Steep" },
  { g: "trust", who: "Sam", full: "Does it really work on sensitive skin?", short: "Works?" },
  { g: "other", who: "Lea", full: "I found a dupe that costs half.", short: "Dupe" },
  { g: "trust", who: "Omar", full: "Never heard of this brand. Legit?", short: "Legit?" },
  { g: "price", who: "Ines", full: "Costs double my usual serum.", short: "Double" },
  { g: "other", who: "Theo", full: "A basic cream is enough for my skin.", short: "Basic" },
];

const END = QUOTES.length + 3; // hold on the full board, then start over
const TICK = 1800;
const PICK = 3; // a group turns green once it holds this many comments: the most repeated one
const tone = (i: number) => ({ "--t": i % 5 }) as CSSProperties;

/** The Wisentry symbol reads each comment and files it into a group; the group that reaches three turns green. Pauses off-screen; under reduced motion
 *  (or without IntersectionObserver) it stays on the finished board. */
export function HearBoard() {
  const root = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(END);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([en]) => setLive(en.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!live || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setStep((s) => (s >= END ? 0 : s + 1)), TICK);
    return () => clearInterval(t);
  }, [live]);

  const count = Math.min(step, QUOTES.length);
  const reading = step >= 1 && step <= QUOTES.length ? QUOTES[step - 1] : null;
  
  return (
    <div className="jb-board" ref={root} aria-hidden="true">
      <div className="jb-in">
        {reading && (
          <p className="jb-incoming" key={step}>
            <span className="jb-av" style={tone(step)}>{reading.who[0]}</span>
            <span className="jb-t">{reading.full}</span>
          </p>
        )}
      </div>

      <div className="jb-core">
        {reading && <span className="jb-pulse" key={step} />}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/wisentry-symbol-azure.svg" alt="" width={30} height={30} />
      </div>
      <span className="jb-stem" />

      <div className="jb-cols">
        {GROUPS.map(({ id, title }) => {
          const mine = QUOTES.slice(0, count).map((q, i) => ({ ...q, i })).filter((q) => q.g === id);
          return (
            <section className={`jb-col${mine.length >= PICK ? " jb-col-on" : ""}`} key={id}>
              <h4>
                <span className="jb-t">{title}</span>
                <span className="jb-count">{mine.length}</span>
              </h4>
              {mine.map((q) => (
                <p className={`jb-q${q.i === step - 1 ? " jb-q-new" : ""}`} key={q.i}>
                  <span className="jb-dot" style={tone(q.i + 1)} />
                  <span className="jb-t">{q.short}</span>
                </p>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
