import { notFound } from "next/navigation";
import { Document } from "../../components/document";
import { getDocument } from "../../lib/content";

export const metadata = { alternates: { canonical: "/docs" } };

export default function Overview() {
  const doc = getDocument("");
  if (!doc) notFound();
  return <Document doc={doc} />;
}
