# CtxFlow documentation

From the workspace root, install with `pnpm install --frozen-lockfile` and start the site with `pnpm --filter @ctxflow/web dev`. Open http://localhost:3000.

```sh
pnpm --filter @ctxflow/web typecheck
pnpm --filter @ctxflow/web lint
pnpm --filter @ctxflow/web build
pnpm --filter @ctxflow/web start
```

## Vercel deployment

1. Import `Shavaiz-Ali/ctxflow` as a Next.js project. Set Root Directory to `apps/web` and enable **Include source files outside of the Root Directory in the Build Step** so the root pnpm workspace and lockfile are available.
2. Use Node.js 24.x. Set `ENABLE_EXPERIMENTAL_COREPACK=1` so the root `packageManager` pins pnpm. Use `pnpm install --frozen-lockfile` for installation and `pnpm run build` for the build. Keep the Next.js output directory default.
3. Set `master` as the production branch. Leave Git pull-request previews enabled and enable automatic exposure of system environment variables.
4. Deploy a preview and inspect `/docs/quickstart`, search, `/robots.txt`, and a missing page. Preview pages opt out of indexing and use the Vercel production origin for canonical URLs when available.
5. After production deployment, add the documentation domain in Vercel if one is available. Apply the DNS records Vercel shows and wait for its certificate to become valid. Set `DOCS_SITE_URL` to the bare HTTPS origin in Production and Preview and redeploy both so their metadata points to the same canonical host.
6. Confirm the production URL serves HTTPS and check its canonical metadata, social card, `/robots.txt`, `/sitemap.xml`, and key docs routes.

With `DOCS_SITE_URL` unset, Vercel's `VERCEL_PROJECT_PRODUCTION_URL` supplies the production origin. Local builds without a configured origin opt out of indexing. No application secrets are required. [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq) · [Corepack settings](https://vercel.com/docs/builds/configure-a-build#corepack) · [System environment variables](https://vercel.com/docs/environment-variables/system-environment-variables)

## Content

Technical pages live in `content/docs`. Add `title` and `description` to MDX frontmatter and use optional `order` to prioritize search suggestions. The path maps to `/docs`, with `index.mdx` serving the overview. Update `lib/navigation.ts` to add a page to the sidebar. Use level 2 through 4 headings for the table of contents and section search. A fenced block can specify a filename after the language, for example `sh setup.sh`.

Next renders local MDX at build time. The browser loads the static search index when the search dialog first opens and ranks pages and sections locally. The `/` overview uses `/docs` as its canonical URL.

The stable instructions describe `0.1.0`. Beta-specific guides describe `0.2.0-beta.2` and state the highest recorded verification level. Cross-check technical changes against the matching release and the Phase 8.1 verification report.

## Interface

The docs use UI SDK for the search dialog, mobile drawer, menus, and tabs. CSS variables define the Vermilion & Ink themes. Keep focus visible, check long code blocks and tables at narrow widths, and verify dialog keyboard controls and reduced-motion behavior when changing the interface.
