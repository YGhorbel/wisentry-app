import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import { PageShell } from "@/components/site/PageShell";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/shadcn/accordion";
import "@/components/guides/guides.css";
import { FAQ_GROUPS, faqJsonLd } from "./faq-data";

const TITLE = "FAQ: What Wisentry Does and Does Not Do | Wisentry";
const INTRO = "Plain answers about what Wisentry does, where its information comes from, and what it does not do.";

export const metadata: Metadata = pageMetadata({ title: TITLE, description: INTRO, path: "/faqs" });

export default function Page() {
  // "<" is escaped so the JSON can never close the script tag.
  const json = JSON.stringify(faqJsonLd()).replace(/</g, "\\u003c");
  return (
    <PageShell>
      <section className="gd-hero" aria-labelledby="faq-title">
        <div className="container">
          <p className="gd-label">FAQ</p>
          <h1 id="faq-title">Questions founders ask</h1>
          <p className="gd-intro">{INTRO}</p>
        </div>
      </section>
      <div className="gd-col gd-faq">
        {FAQ_GROUPS.map((g, gi) => (
          <section key={g.heading} aria-label={g.heading}>
            <h2>{g.heading}</h2>
            {/* Answers stay in the page (keepMounted) so they can be found and read when collapsed. */}
            <Accordion defaultValue={gi === 0 ? [g.items[0].q] : []}>
              {g.items.map((i) => (
                <AccordionItem key={i.q} value={i.q}>
                  <AccordionTrigger className="py-4 text-base">{i.q}</AccordionTrigger>
                  <AccordionContent keepMounted hiddenUntilFound className="text-base leading-relaxed text-[var(--text)]">
                    <p>{i.a}</p>
                    {i.more && (
                      <p>
                        <Link href={i.more.href}>{i.more.label} →</Link>
                      </p>
                    )}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        ))}
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
    </PageShell>
  );
}
