import "@fontsource-variable/inter";
import "./globals.css";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { origin } from "../lib/navigation";

export const metadata: Metadata = {
  metadataBase: origin,
  title: { default: "CtxFlow Documentation", template: "%s | CtxFlow" },
  description:
    "Install CtxFlow and share project context across your coding agents.",
  openGraph: { type: "website", siteName: "CtxFlow Documentation" },
};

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
