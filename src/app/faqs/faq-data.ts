export type Faq = {
  q: string;
  /** Plain text, answer first. The same text feeds the page and the FAQPage structured data. */
  a: string;
  more?: { href: string; label: string };
};

export type FaqGroup = { heading: string; items: Faq[] };

/** Every answer comes from docs/design-brief.md and docs/product-brief.md. No stats, prices or unconfirmed facts. */
export const FAQ_GROUPS: FaqGroup[] = [
  {
    heading: "The basics",
    items: [
      {
        q: "What is Wisentry?",
        a: "Wisentry is an AI market intelligence tool for B2C founders. It reads public conversations to show where your customers gather, what they need, and what to test next. It is not a chatbot or a general analytics dashboard.",
      },
      {
        q: "Who is Wisentry for?",
        a: "Founders of consumer products who are early, work with a small team, and need to decide where to focus first. If you are still working out who your first customers are, it is built for that moment.",
        more: { href: "/use-cases", label: "See how founders use it" },
      },
      {
        q: "What questions does it help answer?",
        a: "Three: where are my customers (platforms, communities, countries and languages), what do they need (problems, objections and unmet needs), and what should I test next (segments and small experiments).",
      },
      {
        q: "Is Wisentry free?",
        a: "Yes. Wisentry is free to use, and we do not ask for money.",
      },
    ],
  },
  {
    heading: "Data and reliability",
    items: [
      {
        q: "Where does the information come from?",
        a: "Wisentry works from public conversations, the places people already talk about products and problems. We have not published the full list of sources yet, so we do not name them here.",
      },
      {
        q: "How reliable are the results?",
        a: "Treat them as evidence to weigh, not a verdict. Public conversation can mislead: a loud thread is not the same as a repeated need. Reports are meant to separate what was observed, what the AI interpreted, and what is only a hypothesis to test.",
        more: { href: "/guides/real-demand-signal-vs-noise", label: "How to tell a real demand signal from noise" },
      },
      {
        q: "Can Wisentry predict whether my product will succeed?",
        a: "No. It cannot promise sales or predict what a person will do. It suggests tests, and the results come from running them.",
        more: { href: "/use-cases/picking-your-first-experiments", label: "Picking your first experiments" },
      },
    ],
  },
  {
    heading: "What Wisentry does not do",
    items: [
      {
        q: "Does Wisentry contact customers, run ads or do SEO for me?",
        a: "No. It does not run outreach, ads or SEO, and it does not send email for you. It shows you what to try, and you run the tests.",
      },
      {
        q: "Can I see a real report?",
        a: "Not yet. The live report is not available. Examples on this site are labelled as samples and are illustrative, not real results.",
      },
    ],
  },
  {
    heading: "Getting started",
    items: [
      {
        q: "How do I get started?",
        a: "Use Get started to go to the sources section, or Book a demo to talk to the team. If you want to read first, the guides cover how to check demand before you build.",
        more: { href: "/guides", label: "Read the guides" },
      },
    ],
  },
];

/** schema.org FAQPage built from the same data the page shows. */
export function faqJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_GROUPS.flatMap((g) => g.items).map((i) => ({
      "@type": "Question",
      name: i.q,
      acceptedAnswer: { "@type": "Answer", text: i.a },
    })),
  };
}
