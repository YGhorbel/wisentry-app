import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { Suspense, isValidElement, type ReactElement } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import AnswersPage from "@/app/dashboard/answers/page";
import MentionsPage from "@/app/dashboard/mentions/page";
import SearchesPage from "@/app/dashboard/searches/page";
import SeoPage from "@/app/dashboard/seo/page";
import SourcesPage from "@/app/dashboard/sources/page";

const pages = {
  answers: AnswersPage,
  mentions: MentionsPage,
  searches: SearchesPage,
  seo: SeoPage,
  sources: SourcesPage,
};

describe("dashboard page Suspense fallbacks", () => {
  for (const [name, Page] of Object.entries(pages)) {
    it(`${name} shows StateSkeleton while loading`, () => {
      const tree = Page() as ReactElement<{ fallback: unknown }>;
      expect(tree.type).toBe(Suspense);
      const fallback = tree.props.fallback;
      expect(isValidElement(fallback)).toBe(true);
      expect((fallback as ReactElement).type).toBe(StateSkeleton);
    });
  }
});
