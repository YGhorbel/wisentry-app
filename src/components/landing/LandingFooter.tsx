"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { SocialIcon, type SocialName } from "@/components/ui/SocialIcon";
import { useHomeHref } from "./home-href";

type FooterLink = { title: string; href: string; social?: SocialName };

const SECTIONS: { label: string; links: FooterLink[] }[] = [
  {
    label: "Product",
    links: [
      { title: "Features", href: "#features" },
      { title: "Pricing", href: "#pricing" },
      { title: "Testimonials", href: "#testimonials" },
      { title: "Integration", href: "/" },
    ],
  },
  {
    label: "Company",
    links: [
      { title: "FAQs", href: "/faqs" },
      { title: "About Us", href: "/about" },
      { title: "Privacy Policy", href: "/privacy" },
      { title: "Terms of Services", href: "/terms" },
    ],
  },
  {
    label: "Resources",
    links: [
      { title: "Blog", href: "/blog" },
      { title: "Changelog", href: "/changelog" },
      { title: "Brand", href: "/brand" },
      { title: "Help", href: "/help" },
    ],
  },
  {
    label: "Social Links",
    links: [
      { title: "Facebook", href: "#", social: "facebook" },
      { title: "Instagram", href: "#", social: "instagram" },
      { title: "Youtube", href: "#", social: "youtube" },
      { title: "LinkedIn", href: "#", social: "linkedin" },
    ],
  },
];

function Reveal({ delay = 0.1, className, children }: { delay?: number; className?: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  // Same markup on server and client (avoids a hydration mismatch); reduced motion just makes the reveal instant.
  return (
    <motion.div
      className={className}
      initial={{ filter: "blur(4px)", y: -8, opacity: 0 }}
      whileInView={{ filter: "blur(0px)", y: 0, opacity: 1 }}
      viewport={{ once: true }}
      transition={reduce ? { duration: 0 } : { delay, duration: 0.8 }}
    >
      {children}
    </motion.div>
  );
}

export function LandingFooter() {
  const homeHref = useHomeHref();
  return (
    <footer className="lp-site-footer lp-dark">
      <div className="container">
        <div className="lp-foot-grid">
          <Reveal className="lp-foot-brand">
            <a href={homeHref("#hero")} aria-label="Wisentry home">
              <Image src="/brand/wisentry-logo-white.svg" alt="" width={140} height={32} className="lp-logo-img" unoptimized />
            </a>
            <p className="lp-foot-copy">© 2026 Wisentry. All rights reserved.</p>
          </Reveal>
          <nav className="lp-foot-cols" aria-label="Footer">
            {SECTIONS.map((section, i) => (
              <Reveal key={section.label} delay={0.1 + i * 0.1}>
                <p className="lp-foot-title">{section.label}</p>
                <ul>
                  {section.links.map((l) => (
                    <li key={l.title}>
                      <a href={l.href}>
                        {l.social && <SocialIcon name={l.social} size={16} />}
                        {l.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </Reveal>
            ))}
          </nav>
        </div>
        <div className="lp-foot-crop" aria-hidden="true">
        </div>
      </div>
    </footer>
  );
}
