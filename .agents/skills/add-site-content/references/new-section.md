# Building a new markdown section (blog or use cases)

Use this only after the user agreed to build the section. Mirror the guides pipeline so the site has one way of doing markdown content. Replace `<section>` with `blog` or `use-cases`.

## Steps

1. **Content folder.** Create `content/<section>/`. One `.md` file per page; filename is the slug.
2. **Loader.** Copy `src/lib/guides.ts` to `src/lib/<section>.ts` and rename the types and exports. Keep the slug check, the date check, hidden drafts, and the error messages that name the file. Keep the front matter the same unless the section truly needs another field (for use cases, resist adding fields until a real file needs one).
3. **Components.** Copy `src/components/guides/` (`GuideIndex`, `GuideMeta`, `GuidePost`, and the css) to `src/components/<section>/` and rename. Reuse `src/components/site/PageShell.tsx` for the frame. Reuse the cover system only if the section wants covers; otherwise leave `GuideCover` out.
4. **Routes.** Copy `src/app/guides/page.tsx` and `src/app/guides/[slug]/page.tsx` to `src/app/<section>/`. Update titles, descriptions and metadata. Keep `generateStaticParams` and the not-found behaviour for unknown and draft slugs.
5. **Nav.** In `src/components/landing/LandingHeader.tsx`, remove `soon: true` from that item. The footer (`LandingFooter.tsx`) already links `/blog`. Check `/use-cases` there too.
6. **Tests.** Copy `tests/guides.test.tsx` to `tests/<section>.test.tsx` and adapt it. Update `tests/home.test.tsx`: the nav test asserts that blog and use cases are not links and that exactly four "Soon" tags exist. Change both to match the new nav.
7. **Docs.** Update `docs/handoff.md` (state) and the Architecture notes in `CLAUDE.md` so the next session knows the section is live.

## Use cases specifics

`src/components/landing/UseCases.tsx` holds four hard-coded summaries and is not rendered anywhere. If the landing page should show use cases later, derive that list from the new section's files so the two never drift apart by hand. Do not edit the static list as if it were the pipeline.

## Verify

Run `npm run lint && npm run build && npm test`, check the new routes in the build output, and look at the index and one page in the browser at desktop and 375px.
