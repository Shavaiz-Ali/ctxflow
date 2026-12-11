import { ChevronDown, GitFork } from "lucide-react";
import Link from "next/link";
import {
  groups,
  headerLinks,
  pathFor,
  publicVersion,
  repository,
} from "../lib/navigation";
import { HeaderActions, NavigationDrawer } from "./header-actions";
import { Icon } from "./icons";

function Brand() {
  return (
    <Link className="brand" href="/">
      <span className="brand-mark" aria-hidden="true">
        <span />
      </span>
      CtxFlow
    </Link>
  );
}

export function Sidebar({ current }: { current: string }) {
  return (
    <nav aria-label="Documentation pages" className="sidebar-nav">
      {groups.map(({ title, pages }) => (
        <details className="nav-group" open key={title}>
          <summary>
            {title}
            <ChevronDown aria-hidden="true" size={15} />
          </summary>
          <ul>
            {pages.map((page) => (
              <li key={page.slug}>
                <Link
                  href={pathFor(page.slug)}
                  aria-current={current === page.slug ? "page" : undefined}
                >
                  <Icon name={page.icon} />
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
          aria-current={pathFor(current) === href ? "page" : undefined}
        >
          {label}
        </Link>
      ))}
      <a href={repository}>
        <GitFork aria-hidden="true" size={18} /> GitHub
      </a>
    </nav>
  );
}

export function Header({ current }: { current: string }) {
  return (
    <header className="site-header">
      <NavigationDrawer>
        <TopLinks current={current} />
        <Sidebar current={current} />
      </NavigationDrawer>
      <Brand />
      <HeaderActions
        version={publicVersion}
        releases={repository + "/releases"}
        navigation={<TopLinks current={current} />}
      />
      <Link href="/docs/quickstart#install-the-cli" className="install-link">
        Install CLI
      </Link>
    </header>
  );
}
