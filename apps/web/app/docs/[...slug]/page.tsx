import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Document } from "../../../components/document";
import { getDocument, getDocuments } from "../../../lib/content";
import { pathFor } from "../../../lib/navigation";

type Props = { params: Promise<{ slug: string[] }> };

export const dynamicParams = false;
export function generateStaticParams() {
  return getDocuments()
    .filter(({ slug }) => slug)
    .map(({ slug }) => ({ slug: slug.split("/") }));
}

async function loadDocument(params: Props["params"]) {
  const doc = getDocument((await params).slug.join("/"));
  if (!doc) notFound();
  return doc;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, title, description } = await loadDocument(params);
  const url = pathFor(slug);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      title,
      description,
      url,
      siteName: "CtxFlow",
      images: [{ url: "/opengraph-image", alt: "CtxFlow Documentation" }],
    },
  };
}

export default async function Page({ params }: Props) {
  return <Document doc={await loadDocument(params)} />;
}
