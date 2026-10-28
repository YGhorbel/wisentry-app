"use client";

import { useEffect, useState } from "react";
import { CtaButtons } from "./CtaButtons";
import { Wordmark } from "./Wordmark";

const WORDS = ["customers", "communities", "markets", "audiences"];

export function Hero() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % WORDS.length), 2400);
    return () => clearInterval(id);
  }, []);

  return (
    <section className="lp-hero lp-dark" id="hero" aria-labelledby="hero-title">
      <div className="container lp-hero-center">
        <a className="lp-hero-pill" href="#sample-report">
          Free to start · see a sample report <span aria-hidden="true">→</span>
        </a>
        <h1 id="hero-title" aria-label="Find your next customers in one click with Wisentry.">
          <span aria-hidden="true">
            Find your next
            <span className="lp-rotor">
              {WORDS.map((w, i) => (
                <span
                  key={w}
                  className="lp-rotor-word"
                  data-state={i === index ? "active" : i < index ? "before" : "after"}
                >
                  {w}
                </span>
              ))}
            </span>
            in one click with <Wordmark tone="dark" />
          </span>
        </h1>
        <p className="lp-hero-sub">
          Discover where your audience gathers, what they need, and which markets are worth testing,
          using evidence from public conversations.
        </p>
        <CtaButtons />
      </div>
    </section>
  );
}
