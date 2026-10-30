"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { CtaLink } from "./CtaLink";

type MenuItem = { title: string; text?: string; href: string };

/** Dropdown content for the two nav items. Every item jumps to a section that exists on this page. */
const MENUS: Record<"how" | "sources", { label: string; href: string; items: MenuItem[] }> = {
  how: {
    label: "Solutions",
    href: "#how-it-works",
    items: [
      { title: "Find your people", href: "#how-it-works" },
      { title: "Hear what they say", href: "#how-it-works" },
      { title: "Pick your next step", href: "#how-it-works" },
    ],
  },
  sources: {
    label: "Sources",
    href: "#sources",
    items: [
      { title: "Blog", text: "Playbooks for finding customers without a big team.", href: "/blog" },
      { title: "Guides", text: "Step-by-step guides to reading market signals.", href: "/guides" },
      { title: "Use Cases", text: "How B2C founders put it to work day to day.", href: "/use-cases" },
    ],
  },
};

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // Desktop dropdown that was clicked shut; it stays shut until the pointer leaves that item.
  const [shut, setShut] = useState<string | null>(null);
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
  const isDesktop = () => window.matchMedia("(min-width: 768px)").matches;

  return (
    <header className={`lp-site-header${scrolled ? " lp-scrolled" : ""}`}>
      <div className="container lp-bar">
        <a className="lp-brand" href="#hero" aria-label="Wisentry home">
          <Image src="/brand/wisentry-logo-azure.svg" alt="" width={140} height={32} className="lp-logo-img" unoptimized />
        </a>
        <nav className={`lp-site-nav${open ? " lp-open" : ""}`} id="site-nav" aria-label="Primary">
          <ul>
            {(Object.keys(MENUS) as (keyof typeof MENUS)[]).map((k) => {
              const m = MENUS[k];
              return (
                <li key={k} className={`lp-has-menu${shut === k ? " lp-menu-off" : ""}`} onMouseLeave={() => shut === k && setShut(null)}>
                  <a
                    href={m.href}
                    onClick={(e) => {
                      if (!isDesktop()) return close();
                      e.preventDefault();
                      setShut(shut === k ? null : k);
                    }}
                  >
                    {m.label}
                  </a>
                  <div className="lp-menu">
                    <ul>
                      {m.items.map((it) => (
                        <li key={it.title}>
                          <a
                            href={it.href}
                            onClick={(e) => {
                              close();
                              if (it.href.startsWith("#")) {
                                e.preventDefault();
                                setShut(k);
                              }
                            }}
                          >
                            <strong>{it.title}</strong>
                            {it.text && <span>{it.text}</span>}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
            <li>
              <a href="/faqs" onClick={close}>FAQ</a>
            </li>
            <li className="lp-nav-cta">
              {/* LAUNCH: change "Start now" back to "Get started". */}
              <CtaLink className="lp-btn lp-btn-primary lp-btn-block" onNavigate={close}>
                Start now
              </CtaLink>
            </li>
          </ul>
        </nav>
        {/* LAUNCH: change "Start now" back to "Get started". */}
        <CtaLink className="lp-btn lp-btn-primary lp-btn-sm lp-hdr-cta">Start now</CtaLink>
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
