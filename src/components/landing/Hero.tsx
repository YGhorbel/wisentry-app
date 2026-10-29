"use client";

import { useEffect, useState } from "react";
import { SocialIcon } from "@/components/ui/SocialIcon";
import { CtaButtons } from "./CtaButtons";
import { DISCORD_URL } from "./cta";
import { Wordmark } from "./Wordmark";

const WORDS = ["customers", "communities", "markets", "audiences"];
// One dark-surface chart colour per word (lime, violet, azure, amber); all four read on Night.
const WORD_COLORS = ["#B6F23A", "#A78BFA", "#5AA2FF", "#FBBF24"];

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
        <a className="lp-hero-pill" href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
          <span className="lp-social-badge lp-social-discord">
            <SocialIcon name="discord" size={16} />
          </span>
          Join our Discord community
          <span className="lp-vh"> (opens in a new tab)</span>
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
                  <mark className="lp-mark lp-mark-word" style={{ "--mk": WORD_COLORS[i] } as React.CSSProperties}>
                    {w}
                  </mark>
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
