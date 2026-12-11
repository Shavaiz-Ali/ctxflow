export const repository = "https://github.com/Shavaiz-Ali/ctxflow";
export const publicVersion = "0.1.0";
export const origin = new URL(
  process.env.DOCS_SITE_URL ?? "http://localhost:3000",
);

export const groups = [
  {
    title: "Getting Started",
    pages: [
      { slug: "", label: "Overview", icon: "home" },
      { slug: "quickstart", label: "Quickstart", icon: "bolt" },
      { slug: "how-it-works", label: "How It Works", icon: "workflow" },
      { slug: "core-concepts", label: "Core Concepts", icon: "layers" },
    ],
  },
  {
    title: "Integrations",
    pages: [
      {
        slug: "integrations/claude-code",
        label: "Claude Code",
        icon: "claude",
      },
      { slug: "integrations/codex", label: "Codex CLI", icon: "codex" },
      {
        slug: "integrations/cursor",
        label: "Cursor",
        icon: "cursor",
        preview: true,
      },
      {
        slug: "integrations/antigravity",
        label: "Google Antigravity",
        icon: "google",
        preview: true,
      },
      { slug: "integrations/t3-code", label: "T3 Code", icon: "t3" },
    ],
  },
  {
    title: "Reference",
    pages: [
      { slug: "reference/cli", label: "CLI Reference", icon: "terminal" },
      {
        slug: "reference/configuration",
        label: "Configuration",
        icon: "settings",
      },
      {
        slug: "reference/local-storage",
        label: "Local Storage (SQLite)",
        icon: "database",
      },
      {
        slug: "reference/environment",
        label: "Environment Variables",
        icon: "variables",
      },
      {
        slug: "reference/daemon",
        label: "Daemon and Synchronization",
        icon: "activity",
      },
    ],
  },
  {
    title: "Troubleshooting",
    pages: [
      {
        slug: "troubleshooting/common-issues",
        label: "Common Issues",
        icon: "warning",
      },
      {
        slug: "troubleshooting/connections",
        label: "Connection Failures",
        icon: "plug",
      },
      {
        slug: "troubleshooting/daemon",
        label: "Daemon Diagnostics",
        icon: "activity",
      },
      {
        slug: "troubleshooting/permissions",
        label: "Permissions & Hooks",
        icon: "lock",
      },
      {
        slug: "troubleshooting/windows",
        label: "Windows Compatibility",
        icon: "monitor",
      },
    ],
  },
] satisfies { title: string; pages: PageLink[] }[];

type PageLink = {
  slug: string;
  label: string;
  icon: string;
  preview?: boolean;
};
export const pages: PageLink[] = groups.flatMap(({ pages }) => pages);
export const pathFor = (slug: string) => (slug ? `/docs/${slug}` : "/");
export const headerLinks = [
  { href: "/", label: "Documentation" },
  { href: "/docs/guides", label: "Guides" },
  { href: "/docs/reference/cli", label: "CLI Reference" },
  { href: "/docs/integrations", label: "Integrations" },
  { href: "/docs/changelog", label: "Changelog" },
];
