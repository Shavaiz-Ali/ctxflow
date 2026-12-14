import type { MetadataRoute } from "next";
import { getDocuments } from "../lib/content";
import { pathFor } from "../lib/navigation";
import { origin } from "../lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: origin.href },
    ...getDocuments().map(({ slug }) => ({
      url: new URL(pathFor(slug), origin).href,
    })),
  ];
}
