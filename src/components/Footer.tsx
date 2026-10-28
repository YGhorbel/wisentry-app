import Image from "next/image";
import Link from "next/link";

const COLS = [
  {
    title: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/pricing", label: "Pricing" },
      { href: "/faq", label: "FAQ" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/about", label: "About" },
      { href: "/#community", label: "Community" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
];

export function Footer() {
  return (
    <footer className="site-footer dark">
      <div className="container">
        <div className="foot-grid">
          <div className="foot-brand">
            <Link href="/" aria-label="Wisentry home">
              <Image
                src="/brand/wisentry-logo-white.svg"
                alt="Wisentry"
                width={491}
                height={112}
                unoptimized
              />
            </Link>
            <p>Know where your users are and how they will react.</p>
          </div>
          <nav className="foot-cols" aria-label="Footer">
            {COLS.map((c) => (
              <div key={c.title}>
                <p className="foot-title">{c.title}</p>
                <ul>
                  {c.links.map((l) => (
                    <li key={l.href}>
                      <Link href={l.href}>{l.label}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <p className="copy">
          ©{" "}
          <span className="ph">[PLACEHOLDER: year/company legal name]</span>{" "}
          Wisentry
        </p>
      </div>
    </footer>
  );
}
