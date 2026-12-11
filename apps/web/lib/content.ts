import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import GithubSlugger from "github-slugger";
import matter from "gray-matter";
import { toString as nodeText } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { pathFor } from "./navigation";

export type Heading = { id: string; title: string; depth: number };
const directory = join(process.cwd(), "content/docs");
const parser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);

function readDocument(relative: string) {
  const { content, data } = matter(
    readFileSync(join(directory, relative), "utf8"),
  );
  const slug =
    relative === "index.mdx" ? "" : relative.slice(0, -4).replaceAll("\\", "/");
  const { title, description, tagline, order } = data;
  if (typeof title !== "string" || typeof description !== "string") {
    throw new Error(`Missing title or description in ${relative}`);
  }

  const slugger = new GithubSlugger();
  const headings: Heading[] = [];
  const sections = [{ title, href: pathFor(slug), text: description }];
  for (const node of parser.parse(content).children) {
    const text = nodeText(node).replace(/\s+/g, " ").trim();
    if (node.type === "heading" && node.depth >= 2 && node.depth <= 4) {
      const id = slugger.slug(text);
      headings.push({ id, title: text, depth: node.depth });
      sections.push({ title: text, href: `${pathFor(slug)}#${id}`, text: "" });
    } else if (text) {
      const section = sections[sections.length - 1];
      section.text += ` ${text}`;
    }
  }
  return {
    slug,
    title,
    description,
    order:
      typeof order === "number" && Number.isFinite(order) ? order : Infinity,
    tagline: typeof tagline === "string" ? tagline : undefined,
    content,
    headings,
    sections,
  };
}

let documents: ReturnType<typeof readDocument>[] | undefined;
export function getDocuments() {
  documents ??= readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".mdx"))
    .sort()
    .map(readDocument)
    .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
  return documents;
}

export function getDocument(slug: string) {
  return getDocuments().find((doc) => doc.slug === slug);
}
