import { sha256 } from "../listener/post";
import type { AnswerTarget } from "./targets";

/** Free, deterministic answers for development and CI. It names the brand in about two answers out of three and cites a few pages. */
export function stubTarget(engineId: string): AnswerTarget {
  return {
    id: "stub", engineId, surface: "api", terms: "ok", price: { typicalUsd: 0, worstUsd: 0 }, cadence: "daily", configured: true,
    async ask(prompt, ctx) {
      const h = parseInt(sha256(`${engineId}|${prompt.text}`).slice(0, 8), 16);
      const brand = ctx.brand;
      const rival = ctx.competitors[h % Math.max(1, ctx.competitors.length)] ?? "a well-known alternative";
      const mentioned = h % 3 !== 0;
      const variants = mentioned
        ? [
            `People often point to ${brand} for this. It gets praise for being gentle, though ${rival} is also popular.`,
            `${rival} is the usual first answer, but ${brand} comes up often and several reviewers prefer it.`,
            `Top picks differ by budget. ${brand} is a solid choice and ${rival} is stronger but pricier.`,
            `Be careful with ${brand}: some users report mixed results, while ${rival} gets steadier reviews.`,
          ]
        : [
            `Most roundups favour ${rival} and a couple of drugstore options. No single product wins every time.`,
            `It depends on your needs. Look for reviews, ingredients and return policies before you buy.`,
          ];
      const text = variants[Math.floor(h / 256) % variants.length];
      const slugged = prompt.text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
      return {
        text,
        citations: [{ url: `https://reviews.example/${slugged}`, title: "Roundup", domain: "reviews.example", index: 0 }, ...(mentioned ? [{ url: `https://forum.example/t/${h % 1000}`, title: "Forum thread", domain: "forum.example", index: 1 }] : [])],
        sources: [],
        searchQueries: [`${prompt.text.toLowerCase()} reviews`],
        modelVersion: "stub-1", inputTokens: 200, outputTokens: 120, costUsd: 0,
      };
    },
  };
}
