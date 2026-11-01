import Link from "next/link";
import { GuideMeta } from "@/components/guides/GuideMeta";
import type { Entry, EntryMeta } from "@/lib/collection";
import type { SectionCopy } from "./ContentIndex";
import "@/components/guides/guides.css";

/** Title (the page's only h1), meta, article body and links to other entries. */
export function ContentPost({ entry, more, copy }: { entry: Entry; more: EntryMeta[]; copy: SectionCopy }) {
  return (
    <article className="gd-post" aria-labelledby="entry-title">
      <header className="gd-post-head">
        <div className="gd-col">
          <Link className="gd-back" href={copy.base}>← {copy.back}</Link>
          <GuideMeta guide={entry} />
          <h1 id="entry-title">{entry.title}</h1>
          <p className="gd-lead">{entry.summary}</p>
        </div>
      </header>
      <div className="gd-col">
        {/* Trusted in-repo markdown (content/), rendered to HTML at build time. */}
        <div className="gd-prose" dangerouslySetInnerHTML={{ __html: entry.html }} />
        {more.length > 0 && (
          <nav className="gd-more" aria-labelledby="more-entries">
            <h2 id="more-entries">{copy.moreHeading}</h2>
            <ul>
              {more.map((e) => (
                <li key={e.slug}>
                  <Link href={`${copy.base}/${e.slug}`}>
                    <strong>{e.title}</strong>
                    <span>{e.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <p className="gd-foot">
          <Link className="gd-back" href={copy.base}>← {copy.back}</Link>
        </p>
      </div>
    </article>
  );
}
