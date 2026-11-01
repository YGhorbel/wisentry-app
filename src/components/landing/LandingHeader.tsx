"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Icon } from "@/components/ui/Icon";
import { CtaLink } from "./CtaLink";
import { useHomeHref } from "./home-href";

/** `soon`: the page isn't built yet, so the item shows a "Soon" tag and is not a link. Drop the flag once the route exists. */
type MenuItem = { title: string; text?: string; href: string; soon?: boolean };

/** Dropdown content for the nav items. */
const MENUS: Record<"sources", { label: string; href: string; items: MenuItem[] }> = {
  // Parked for later: a "Solutions" dropdown. Add `how` back to the key type above to use it.
  // how: {
  //   label: "Solutions",
  //   href: "#how-it-works",
  //   items: [
  //     { title: "Find your people", href: "#how-it-works" },
  //     { title: "Hear what they say", href: "#how-it-works" },
  //     { title: "Pick your next step", href: "#how-it-works" },
  //   ],
  // },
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
const FAQ_SOON = false;

const Soon = () => <Badge variant="secondary" className="ml-2 align-[1px] text-muted-foreground">Soon</Badge>;

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // Desktop dropdown that was clicked shut; it stays shut until the pointer leaves that item.
  const [shut, setShut] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // Off the home page, "#anchor" links become "/#anchor" so they lead back to the home sections.
  const homeHref = useHomeHref();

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
        <a className="lp-brand" href={homeHref("#hero")} aria-label="Wisentry home">
          <Image src="/brand/wisentry-logo-azure.svg" alt="" width={140} height={32} className="lp-logo-img" unoptimized />
        </a>
        <nav className={`lp-site-nav${open ? " lp-open" : ""}`} id="site-nav" aria-label="Primary">
          <ul>
            <li>
              <a href={homeHref("#hero")} onClick={close}>Home</a>
            </li>
            {(Object.keys(MENUS) as (keyof typeof MENUS)[]).map((k) => {
              const m = MENUS[k];
              return (
                <li key={k} className={`lp-has-menu${shut === k ? " lp-menu-off" : ""}`} onMouseLeave={() => shut === k && setShut(null)}>
                  <a
                    href={homeHref(m.href)}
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
                          {it.soon ? (
                            <span className="lp-menu-soon" aria-disabled="true">
                              <strong>{it.title} <Soon /></strong>
                              {it.text && <span>{it.text}</span>}
                            </span>
                          ) : (
                          <a
                            href={homeHref(it.href)}
                            onClick={(e) => {
                              close();
                              if (homeHref(it.href).startsWith("#")) {
                                e.preventDefault();
                                setShut(k);
                              }
                            }}
                          >
                            <strong>{it.title}</strong>
                            {it.text && <span>{it.text}</span>}
                          </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
            <li>
              {FAQ_SOON ? (
                <span className="lp-nav-soon" aria-disabled="true">FAQ <Soon /></span>
              ) : (
                <a href="/faqs" onClick={close}>FAQ</a>
              )}
            </li>
            <li className="lp-nav-cta">
              {/* LAUNCH: change "Start now" back to "Get started". */}
              <CtaLink className="w-full [--edge:#0747b8]" onNavigate={close}>
                Start now
              </CtaLink>
            </li>
          </ul>
        </nav>
        {/* LAUNCH: change "Start now" back to "Get started". */}
        <CtaLink size="cta-sm" className="lp-hdr-cta [--edge:#0747b8]">Start now</CtaLink>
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
