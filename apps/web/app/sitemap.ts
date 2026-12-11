import type { MetadataRoute } from "next";
import { getDocuments } from "../lib/content";
import { origin, pathFor } from "../lib/navigation";

export default function sitemap(): MetadataRoute.Sitemap {
  return getDocuments().map(({ slug }) => ({
    url: new URL(pathFor(slug), origin).href,
  }));
}
