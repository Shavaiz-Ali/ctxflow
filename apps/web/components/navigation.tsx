"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  groups,
  headerLinks,
  pathFor,
  publicVersion,
  repository,
} from "../lib/navigation";
import { Brand, GitHubMark } from "./brand";
import { NavigationDrawer, ThemeMenu, VersionMenu } from "./header-actions";
import { Icon } from "./icons";
import {
  navigateArticleFragment,
  ReadingPosition,
  scrollToArticle,
} from "./reading-position";
import { DocsSearch } from "./search";

function Sidebar({
  current,
  collapsed,
  onToggle,
}: {
  current: string;
  collapsed: string[];
  onToggle: (title: string, open: boolean) => void;
}) {
  return (
    <nav aria-label="Documentation pages" className="sidebar-nav">
      {groups.map(({ title, pages }) => (
        <details
          className="nav-group"
          open={!collapsed.includes(title)}
          key={title}
          onToggle={(event) => onToggle(title, event.currentTarget.open)}
        >
          <summary>
            {title}
            <ChevronDown aria-hidden="true" size={14} />
          </summary>
          <ul>
            {pages.map((page) => (
              <li key={page.slug}>
                <Link
                  href={pathFor(page.slug)}
                  scroll={false}
                  aria-current={
                    current === pathFor(page.slug) ? "page" : undefined
                  }
                >
                  <Icon name={page.icon} size={17} />
                  <span>{page.label}</span>
                  {"preview" in page && page.preview && (
                    <span className="preview">Preview</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </nav>
  );
}

function TopLinks({ current }: { current: string }) {
  return (
    <nav className="top-nav" aria-label="Main navigation">
      {headerLinks.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          scroll={false}
          aria-current={current === href ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

function GitHubLink({ showLabel = false }: { showLabel?: boolean }) {
  return (
    <a
      className={showLabel ? "github-link" : "github-link icon-button"}
      href={repository}
      aria-label="GitHub"
      title="GitHub"
    >
      <GitHubMark />
      {showLabel && <span>GitHub</span>}
    </a>
  );
}

export function DocumentationFrame({ children }: { children: ReactNode }) {
  const current = usePathname();
  const [collapsed, setCollapsed] = useState<string[]>([]);

  function onToggle(title: string, open: boolean) {
    setCollapsed((previous) => {
      if (open === !previous.includes(title)) return previous;
      return open
        ? previous.filter((group) => group !== title)
        : [...previous, title];
    });
  }

  const sidebar = (
    <Sidebar current={current} collapsed={collapsed} onToggle={onToggle} />
  );
  const installPage = "/docs/quickstart";
  const installHash = "#install-the-cli";
  return (
    <div className="docs-viewport">
      <div className="site">
        <Link
          className="skip-link"
          href="#main"
          scroll={false}
          onNavigate={(event) => {
            event.preventDefault();
            document.getElementById("main")?.focus({ preventScroll: true });
            scrollToArticle("");
          }}
        >
          Skip to content
        </Link>
        <header className="site-header">
          <div className="header-start">
            <NavigationDrawer>
              <TopLinks current={current} />
              <div className="drawer-shortcuts">
                <GitHubLink showLabel />
              </div>
              {sidebar}
            </NavigationDrawer>
            <Brand />
            <VersionMenu
              version={publicVersion}
              releases={`${repository}/releases`}
            />
          </div>
          <TopLinks current={current} />
          <div className="header-end">
            <div className="header-tools">
              <DocsSearch />
              <GitHubLink />
              <ThemeMenu />
            </div>
            <Link
              href={installPage + installHash}
              scroll={false}
              className="install-link"
              onNavigate={(event) => {
                if (current !== installPage) return;
                event.preventDefault();
                navigateArticleFragment(installHash);
              }}
            >
              Install CLI
            </Link>
          </div>
        </header>
        <div className="docs-layout">
          <aside className="sidebar" aria-label="Documentation sidebar">
            {sidebar}
          </aside>
          {children}
        </div>
        <ReadingPosition pathname={current} />
      </div>
    </div>
  );
}
