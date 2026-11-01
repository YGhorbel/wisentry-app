import Link from "next/link";
import type { Guide, GuideMeta as Meta } from "@/lib/guides";
import { GuideMeta } from "./GuideMeta";
import "./guides.css";

/** /guides/[slug]: title (the page's only h1), meta, article body and links to other guides. */
export function GuidePost({ guide, more }: { guide: Guide; more: Meta[] }) {
  return (
    <article className="gd-post" aria-labelledby="guide-title">
      <header className="gd-post-head">
        <div className="gd-col">
          <Link className="gd-back" href="/guides">← Back to guides</Link>
          <GuideMeta guide={guide} />
          <h1 id="guide-title">{guide.title}</h1>
          <p className="gd-lead">{guide.summary}</p>
        </div>
      </header>
      <div className="gd-col">
        {/* Trusted in-repo markdown (content/guides), rendered to HTML at build time. */}
        <div className="gd-prose" dangerouslySetInnerHTML={{ __html: guide.html }} />
        {more.length > 0 && (
          <nav className="gd-more" aria-labelledby="more-guides">
            <h2 id="more-guides">More guides</h2>
            <ul>
              {more.map((g) => (
                <li key={g.slug}>
                  <Link href={`/guides/${g.slug}`}>
                    <strong>{g.title}</strong>
                    <span>{g.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <p className="gd-foot">
          <Link className="gd-back" href="/guides">← Back to guides</Link>
        </p>
      </div>
    </article>
  );
}
