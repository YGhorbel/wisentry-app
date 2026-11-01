import Link from "next/link";
import { GuideCover } from "@/components/guides/GuideCover";
import { GuideMeta } from "@/components/guides/GuideMeta";
import type { EntryMeta } from "@/lib/collection";
import "@/components/guides/guides.css";

export type SectionCopy = {
  /** Route base, e.g. "/blog". */
  base: string;
  label: string;
  title: string;
  intro: string;
  /** Card link text, e.g. "Read post". */
  more: string;
  /** Back link text, e.g. "Back to blog". */
  back: string;
  empty: string;
  moreHeading: string;
  /** Show the guides-style cover art on cards (needs `cover` front matter; unknown keys fall back to a plain cover). */
  covers?: boolean;
};

/** Index hero plus a card grid (newest first, as given). Reuses the guides styles; cover art only when `copy.covers` is set. */
export function ContentIndex({ copy, items }: { copy: SectionCopy; items: EntryMeta[] }) {
  return (
    <>
      <section className="gd-hero" aria-labelledby="section-title">
        <div className="container">
          <p className="gd-label">{copy.label}</p>
          <h1 id="section-title">{copy.title}</h1>
          <p className="gd-intro">{copy.intro}</p>
        </div>
      </section>
      <section className="gd-list" aria-label={`All ${copy.label.toLowerCase()}`}>
        <div className="container">
          {items.length ? (
            <ul className="gd-grid">
              {items.map((e) => (
                <li className="gd-card" key={e.slug}>
                  {copy.covers && <GuideCover cover={e.cover} role={e.role} />}
                  <div className="gd-card-body">
                    <GuideMeta guide={e} />
                    <h2 className="gd-card-title">
                      <Link href={`${copy.base}/${e.slug}`}>{e.title}</Link>
                    </h2>
                    <p className="gd-card-summary">{e.summary}</p>
                    <span className="gd-card-more" aria-hidden="true">{copy.more} →</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="gd-empty">{copy.empty}</p>
          )}
        </div>
      </section>
    </>
  );
}
