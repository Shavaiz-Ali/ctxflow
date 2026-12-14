import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DocumentationFrame } from "../../components/navigation";

export const metadata: Metadata = {
  title: { default: "CtxFlow Documentation", template: "%s | CtxFlow" },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return <DocumentationFrame>{children}</DocumentationFrame>;
}
