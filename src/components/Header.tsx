"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export const NAV_LINKS = [
  { href: "/features", label: "Features" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/faq", label: "FAQ" },
];

export function Header() {
  const [open, setOpen] = useState(false);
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
    document.addEventListener("keydown", onKey);
    mq.addEventListener("change", onMq);
    return () => {
      document.removeEventListener("keydown", onKey);
      mq.removeEventListener("change", onMq);
    };
  }, [open]);

  return (
    <header className="site-header">
      <div className="container bar">
        <Link className="brand" href="/" aria-label="Wisentry home">
          <Image
            src="/brand/wisentry-logo-azure.svg"
            alt="Wisentry"
            width={491}
            height={112}
            priority
            unoptimized
          />
        </Link>
        <nav
          className={`site-nav${open ? " open" : ""}`}
          id="site-nav"
          aria-label="Primary"
        >
          <ul>
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <Link href={l.href} onClick={() => setOpen(false)}>
                  {l.label}
                </Link>
              </li>
            ))}
            <li className="nav-cta">
              <Button href="/#preview" className="btn-block">
                Get your free preview
              </Button>
            </li>
          </ul>
        </nav>
        <Button href="/#preview" small className="hdr-cta">
          Get your free preview
        </Button>
        <button
          ref={btnRef}
          className="menu-btn"
          type="button"
          aria-expanded={open}
          aria-controls="site-nav"
          aria-label={open ? "Close menu" : "Menu"}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name="menu" className="i-menu" />
          <Icon name="close" className="i-close" />
        </button>
      </div>
    </header>
  );
}
