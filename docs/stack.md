# Stack and dependency reference

Checked 2026-10-30 (updated after the latest-versions pass). Versions are what is installed and passes `npm run lint`, `npm test` and `npm run build`. `npm audit --omit=dev`: 0 vulnerabilities.

## Installed

| Area | Package | Version |
|---|---|---|
| Runtime | Node / npm | 22.22.2 / 10.9.7 (CI uses Node 22) |
| Framework | next (Turbopack) | 16.4.3 |
| UI | react / react-dom | 19.3.1 |
| Styling | tailwindcss, @tailwindcss/turbopack | 4.3.3 |
| Components | shadcn CLI (style `base-nova`, Base UI) | 4.23.0 |
| Components | @base-ui/react | 1.9.0 |
| Components | class-variance-authority, clsx, tailwind-merge | 0.7.1, 2.1.1, 3.7.0 |
| Components | tw-animate-css | 1.4.0 |
| Icons | lucide-react, react-icons | 1.65.0, 5.7.0 |
| Animation | motion | 14.9.0 |
| Language | typescript | 5.9.3 |
| Tests | vitest, @testing-library/react, jsdom | 5.0.5, 16.3.3, 30.1.3 |
| Lint | eslint, eslint-config-next | 10.14.0, 16.4.3 |
| Types | @types/node | 26.6.6 |

## Latest-version notes

- **ESLint 10.14 + @types/node 26.6.6**: upgraded and verified (lint catches errors, tests, build, `npm ci`). `eslint-config-next` 16.4.3 still declares ESLint <=9 in its plugin peer ranges, so npm prints peer warnings; it works in practice. Recheck when Next ships a config that lists ESLint 10.
- **@types/node 26 on Node 22**: types may allow APIs that Node 22 lacks. Do not use a Node API without checking it exists in Node 22.
- **TypeScript stays on 5.9.3**: TS 7.0.2 compiles and builds, but `typescript-eslint` throws "does not support TS 7.0", which breaks `npm run lint`. Upgrade once typescript-eslint supports it.
- **Next 16.4.3**: already the latest.

## Planned for the dashboard (not installed yet)

Add only what a feature needs. Versions as of 2026-10-30.

| Need | Package | Version | Note |
|---|---|---|---|
| Charts | recharts (via shadcn `chart`) | 3.10.1 | `npx shadcn@latest add chart` |
| Tables | @tanstack/react-table | 9.3.1 | v9 API differs from most tutorials; read the docs first |
| Server data | @tanstack/react-query | 5.105.0 | |
| Forms | react-hook-form, zod, @hookform/resolvers | 7.91.0, 4.6.7, 6.0.2 | Zod 4 and resolvers 6 are recent majors |
| Toasts | sonner | 2.0.8 | shadcn `sonner` |
| Dates | date-fns | 4.4.0 | |
| Theme | next-themes | 0.4.6 | only if the dashboard gets a light/dark toggle |

Open decisions that matter more than the packages: auth, database, backend/API, and who logs in. The marketing site has no backend today.

## shadcn setup notes

- Components live in `src/components/shadcn/` (alias `ui` in `components.json`), not `src/components/ui/`, because `ui/Button.tsx` and `ui/Card.tsx` belong to the parked `/features` pages and would clash on case-insensitive filesystems.
- shadcn tokens in `src/app/globals.css` are mapped to the Wisentry palette. Do not re-run `shadcn init` over it: it re-adds neutral greys, the Geist font, and overrides `--radius-*` and `--color-muted`.
- `--color-muted` stays the brand text grey, so `bg-muted` is not defined. Use `bg-secondary` for light fills.
- Tailwind utilities are layered below the unlayered global CSS. Global `a` rules exclude `[data-slot="button"]` so button links keep their colours.
- Link-style buttons: use `buttonVariants` on a real `<a>` (see `landing/CtaLink.tsx`). Base UI `Button` rendered as a link adds `role="button"`.
- After `shadcn add`, check the generated files import `cn` from `@/lib/utils`.
- Brand CTA variants (`cta`, `cta-white`, sizes `cta`, `cta-sm`) are custom additions in `button.tsx`.

## Update routine

```bash
npm outdated
npm install <pkg>@<version>
npm run lint && npm test && npm run build
```
