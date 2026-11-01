# Building a new markdown section

Use this only after the user agreed to build the section (for example `/md-files`). Blog and use cases were built this way and are the working examples. Replace `<section>` with the folder and route name.

## Steps

1. **Content folder.** Create `content/<section>/`. One `.md` file per page; filename is the slug.
2. **Loader.** Add `src/lib/<section>.ts`, three lines, modelled on `src/lib/blog.ts`: `export const x = createCollection("<section>", "<Label>", "<Default topic>")`. `src/lib/collection.ts` already handles front matter, the slug and date checks, hidden drafts and error messages that name the file. Do not copy `guides.ts`. Add front matter fields only if a real file needs one.
3. **Routes.** Copy `src/app/blog/` (`page.tsx`, `copy.ts`, `[slug]/page.tsx`) to `src/app/<section>/` and change the loader import, the copy (label, title, intro, button text) and the metadata. Keep `generateStaticParams` with its fallback slug and the `notFound()` behaviour for unknown and draft slugs.
4. **Components.** Reuse `src/components/content/ContentIndex.tsx` and `ContentPost.tsx` through the `copy` object. They use the guides styles, so no new css is needed. For cover art set `covers: true` in the section's `copy.ts` and follow `docs/guides-cover-system.md` (the blog does this).
5. **Nav.** In `src/components/landing/LandingHeader.tsx`, remove `soon: true` from the item. Check the footer (`LandingFooter.tsx`) links to the route.
6. **Tests.** Add the section to `tests/content-sections.test.tsx` (the `describe.each` and the page tests). Update `tests/home.test.tsx`: the nav test counts the "Soon" tags and asserts which items are links, so change both to match the new nav.
7. **Content.** Add at least one file. An empty section shows its empty state, but the build passes only because of the fallback slug.
8. **Docs.** Update the markdown-sections line in `CLAUDE.md` and the table in `SKILL.md`, and `docs/handoff.md` if it covers state.

## Use cases note

`src/components/landing/UseCases.tsx` holds four hard-coded summaries and is not rendered anywhere. If the landing page shows use cases later, derive that list from `content/use-cases/` so the two never drift apart by hand.

## Verify

Run `npm run lint && npm run build && npm test`, check the new routes in the build output, and look at the index and one page in the browser at desktop and 375px.
