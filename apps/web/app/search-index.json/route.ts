import { getDocuments } from "../../lib/content";

export const dynamic = "force-static";

export function GET() {
  return Response.json(
    getDocuments().flatMap((doc) =>
      doc.sections.map((section) => ({
        ...section,
        text: section.text.trim(),
        page: doc.title,
      })),
    ),
  );
}
