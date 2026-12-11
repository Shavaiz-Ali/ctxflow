# CtxFlow documentation

Install dependencies from the workspace root with `pnpm install --frozen-lockfile`. Start the site with `pnpm --filter @ctxflow/web dev` and open http://localhost:3000.

```sh
pnpm --filter @ctxflow/web typecheck
pnpm --filter @ctxflow/web lint
pnpm --filter @ctxflow/web build
pnpm --filter @ctxflow/web start
```

Set `DOCS_SITE_URL` to the site's public origin when building outside local development. Next uses that origin for canonical URLs, sitemap URLs, and Open Graph metadata.

## Content

Technical pages live in `content/docs`. Add an MDX file with `title` and `description` in its frontmatter. An optional numeric `order` prioritizes pages in the search suggestions and generated inventory. Its folder path determines its URL under `/docs` except for `index.mdx`, which is the root overview. Update `lib/navigation.ts` to add a page to the sidebar. Use level 2 through 4 headings for the generated table of contents and section search. A fenced code block accepts a filename after its language, for example `sh setup.sh`.

Next renders local MDX at build time. The static search index includes page and section titles plus their source text. The browser fetches the index when the search dialog first opens and ranks matching sections locally.

Public CLI instructions refer to v0.1.0. Pages for development integrations identify the repository version and the highest recorded verification level. Use the release tag and the repository's Phase 8.1 report when changing technical instructions.

## Interface

The site uses UI SDK for dialog, command search, mobile drawer, menus, and tabs. CSS variables define the cream and olive light theme and olive charcoal dark theme. Modern Web Guidance informed the early theme preference script, system color scheme and reduced motion support, modal focus behavior, responsive table scrolling, landmarks, and visible keyboard focus. The decorative botanical image was generated for this site.

Both agent references can be installed locally using the official commands.

```sh
npx skills@latest add vercel-labs/ui --skill ui-sdk
npx modern-web-guidance@latest install
```
