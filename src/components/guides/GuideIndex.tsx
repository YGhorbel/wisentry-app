import Link from "next/link";
import type { GuideMeta as Meta } from "@/lib/guides";
import { GuideCover } from "./GuideCover";
import { GuideMeta } from "./GuideMeta";
import "./guides.css";

export function GuideCard({ guide }: { guide: Meta }) {
  return (
    <li className="gd-card">
      <GuideCover cover={guide.cover} role={guide.role} />
      <div className="gd-card-body">
        <GuideMeta guide={guide} />
        <h2 className="gd-card-title">
          <Link href={`/guides/${guide.slug}`}>{guide.title}</Link>
        </h2>
        <p className="gd-card-summary">{guide.summary}</p>
        <span className="gd-card-more" aria-hidden="true">Read guide →</span>
      </div>
    </li>
  );
}

/** /guides: page hero plus a card grid (newest first, as given). */
export function GuideIndex({ guides }: { guides: Meta[] }) {
  return (
    <>
      <section className="gd-hero" aria-labelledby="guides-title">
        <div className="container">
          <p className="gd-label">Guides</p>
          <h1 id="guides-title">Guides to reading market signals</h1>
          <p className="gd-intro">Short, practical methods for finding real demand before you build.</p>
        </div>
      </section>
      <section className="gd-list" aria-label="All guides">
        <div className="container">
          {guides.length ? (
            <ul className="gd-grid">
              {guides.map((g) => (
                <GuideCard key={g.slug} guide={g} />
              ))}
            </ul>
          ) : (
            <p className="gd-empty">No guides yet. New guides will appear here.</p>
          )}
        </div>
      </section>
    </>
  );
}
