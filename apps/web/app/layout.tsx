import "@fontsource-variable/inter";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { allowIndexing, origin } from "../lib/site";

export const metadata: Metadata = {
  metadataBase: origin,
  title: { default: "CtxFlow Documentation", template: "%s | CtxFlow" },
  description:
    "Install CtxFlow and share project context across your coding agents.",
  robots: allowIndexing ? undefined : { index: false, follow: false },
  openGraph: {
    type: "website",
    siteName: "CtxFlow",
    title: "CtxFlow Documentation",
    description:
      "Install CtxFlow and share project context across your coding agents.",
  },
};

export const viewport: Viewport = { viewportFit: "cover" };

const themeScript =
  'try{const theme=localStorage.getItem("ctxflow-theme");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme}catch{}';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script>{themeScript}</script>
      </head>
      <body>{children}</body>
    </html>
  );
}
