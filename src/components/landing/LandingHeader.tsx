"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { CtaLink } from "./CtaLink";

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const mq = window.matchMedia("(min-width: 768px)");
    const onMq = () => setOpen(false);
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("keydown", onKey);
    mq.addEventListener("change", onMq);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("keydown", onKey);
      mq.removeEventListener("change", onMq);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header className={`lp-site-header${scrolled ? " lp-scrolled" : ""}`}>
      <div className="container lp-bar">
        <a className="lp-brand" href="#hero" aria-label="Wisentry home">
          <Image src="/brand/wisentry-logo-white.svg" alt="" width={140} height={32} className="lp-logo-img" unoptimized />
        </a>
        <nav className={`lp-site-nav${open ? " lp-open" : ""}`} id="site-nav" aria-label="Primary">
          <ul>
            <li>
              <a href="#how-it-works" onClick={close}>How it works</a>
            </li>
            <li>
              <a href="#sample-report" onClick={close}>Sample report</a>
            </li>
            <li className="lp-nav-cta">
              <CtaLink className="lp-btn lp-btn-primary lp-btn-block" onNavigate={close}>
                Get started
              </CtaLink>
            </li>
          </ul>
        </nav>
        <CtaLink className="lp-btn lp-btn-primary lp-btn-sm lp-hdr-cta">Get started</CtaLink>
        <button
          ref={btnRef}
          className="lp-menu-btn"
          type="button"
          aria-expanded={open}
          aria-controls="site-nav"
          aria-label={open ? "Close menu" : "Menu"}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="menu" className="lp-i-menu" />
          <Icon name="close" className="lp-i-close" />
        </button>
      </div>
    </header>
  );
}
