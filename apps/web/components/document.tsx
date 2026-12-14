import { ArrowLeft, ArrowRight } from "lucide-react";
import Link from "next/link";
import { MDXRemote } from "next-mdx-remote/rsc";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import type { getDocument } from "../lib/content";
import { remarkDocumentation } from "../lib/mdx";
import { groups, pages, pathFor } from "../lib/navigation";
import { Icon } from "./icons";
import { mdxComponents } from "./mdx-components";
import { TableOfContents } from "./toc";

export function Document({
  doc,
}: {
  doc: NonNullable<ReturnType<typeof getDocument>>;
}) {
  const overview = doc.slug === "";
  const index = pages.findIndex(({ slug }) => slug === doc.slug);
  const section = groups.find(({ pages }) =>
    pages.some(({ slug }) => slug === doc.slug),
  );
  const previous = pages[index - 1];
  const next = index >= 0 ? pages[index + 1] : undefined;
  return (
    <div className="docs-page">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard readers can focus and scroll the article. */}
      <main id="main" tabIndex={0} className="main">
        <div
          className={overview ? "article-content overview" : "article-content"}
        >
          <article>
            <header className="article-header">
              {overview ? (
                <div className="eyebrow">
                  <Icon name="file" size={20} />
                  Documentation
                </div>
              ) : (
                <nav className="breadcrumbs" aria-label="Breadcrumb">
                  <Link href="/docs" scroll={false}>
                    Documentation
                  </Link>
                  <span aria-hidden="true">/</span>
                  <span>{section?.title ?? doc.title}</span>
                </nav>
              )}
              <h1>{doc.title}</h1>
              {doc.tagline ? (
                <p className="tagline">{doc.tagline}</p>
              ) : (
                <p className="description">{doc.description}</p>
              )}
            </header>
            <div className="prose">
              <MDXRemote
                source={doc.content}
                components={mdxComponents}
                options={{
                  mdxOptions: {
                    remarkPlugins: [remarkGfm, remarkDocumentation],
                    rehypePlugins: [rehypeHighlight],
                  },
                }}
              />
            </div>
          </article>
          {!overview && (previous || next) && (
            <nav className="page-nav" aria-label="Adjacent documentation">
              {previous && (
                <Link href={pathFor(previous.slug)} scroll={false}>
                  <ArrowLeft aria-hidden="true" size={18} />
                  {previous.label}
                </Link>
              )}
              {next && (
                <Link
                  className="next-page"
                  href={pathFor(next.slug)}
                  scroll={false}
                >
                  {next.label}
                  <ArrowRight aria-hidden="true" size={18} />
                </Link>
              )}
            </nav>
          )}
        </div>
      </main>
      <TableOfContents headings={doc.headings} />
    </div>
  );
}
