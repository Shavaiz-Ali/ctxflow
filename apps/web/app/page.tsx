import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  GitBranch,
  Terminal,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Brand, GitHubMark } from "../components/brand";
import { Copy } from "../components/copy";
import { ThemeMenu } from "../components/header-actions";
import { ContextFlow, Handoff, Reveal } from "../components/home-motion";
import { Icon } from "../components/icons";
import { pages, pathFor, repository } from "../lib/navigation";
import "./home.css";

const title = "CtxFlow — Shared memory for coding agents";
const description =
  "Give your coding agents the project decisions, constraints, and tasks you saved in your Git checkout.";
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "CtxFlow",
    title,
    description,
    url: "/",
    images: [{ url: "/opengraph-image", alt: "CtxFlow Documentation" }],
  },
};

const integrations = pages.filter(({ slug }) =>
  slug.startsWith("integrations/"),
);
const install = "npm install -g @getctxflow/cli";

export default function Home() {
  return (
    <div className="home">
      <a className="skip-link" href="#home-main">
        Skip to content
      </a>
      <header className="home-header">
        <div className="home-wrap home-nav">
          <Brand />
          <nav aria-label="Main navigation">
            <Link href="/docs">Documentation</Link>
            <a href="#handoff">How it works</a>
            <Link href="/docs/integrations">Integrations</Link>
            <Link href="/docs/reference/cli">CLI reference</Link>
          </nav>
          <div className="home-tools">
            <a
              className="icon-button"
              href={repository}
              aria-label="GitHub repository"
            >
              <GitHubMark />
            </a>
            <ThemeMenu />
            <Link className="home-quickstart" href="/docs/quickstart">
              Quickstart <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>
      <main id="home-main" tabIndex={-1}>
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-wrap home-stage">
            <div className="home-copy">
              <Reveal>
                <h1 id="home-title">
                  Shared memory
                  <br />
                  for coding <span>agents.</span>
                </h1>
              </Reveal>
              <Reveal delay={0.09}>
                <p className="home-lead">
                  Switch from Claude Code to Codex without explaining your
                  project again. CtxFlow keeps decisions, constraints, and open
                  tasks on your machine, ready for the next session.
                </p>
              </Reveal>
              <Reveal delay={0.16}>
                <div className="home-actions">
                  <Link className="home-primary" href="/docs/quickstart">
                    Get started <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                  <Link className="home-link" href="/docs">
                    <BookOpen size={17} aria-hidden="true" /> Read the docs
                  </Link>
                </div>
                <div className="home-install">
                  <code>
                    <span aria-hidden="true">$</span> {install}
                  </code>
                  <Copy value={install} />
                </div>
              </Reveal>
            </div>
            <ContextFlow />
          </div>
        </section>

        <nav className="home-integrations" aria-label="Agent integrations">
          <div className="home-wrap home-agent-list">
            {integrations.map(({ slug, label, icon, preview }) => (
              <Link key={slug} href={pathFor(slug)}>
                <Icon name={icon} size={26} />
                <span>{label}</span>
                {preview && <small>Preview</small>}
                {slug === "integrations/t3-code" && <small>Beta</small>}
              </Link>
            ))}
          </div>
        </nav>

        <section
          className="home-wrap home-example"
          id="handoff"
          aria-labelledby="home-example-title"
        >
          <Reveal>
            <div className="home-example-heading">
              <h2 id="home-example-title">One decision, two sessions.</h2>
              <p>
                You’ve settled on a retry limit with Claude Code. Here’s how
                Codex can pick it up when you come back to implement it.
              </p>
            </div>
          </Reveal>
          <Handoff />
        </section>

        <section className="home-reference" aria-label="Working with context">
          <div className="home-wrap home-topics">
            <Link href="/docs/core-concepts#projects-and-branches">
              <GitBranch size={23} aria-hidden="true" />
              <span>
                <strong>What follows a branch?</strong>Keep a task on one branch
                or share a rule across your project.
              </span>
              <ArrowUpRight size={19} aria-hidden="true" />
            </Link>
            <Link href="/docs/reference/local-storage">
              <Icon name="database" size={23} />
              <span>
                <strong>Where is it stored?</strong>Find your local SQLite
                database, back it up, and manage records.
              </span>
              <ArrowUpRight size={19} aria-hidden="true" />
            </Link>
          </div>
        </section>
        <section
          className="home-wrap home-start"
          aria-labelledby="home-start-title"
        >
          <Reveal>
            <div>
              <h2 id="home-start-title">Connect your first project.</h2>
              <p>After installing the CLI, run setup from your Git checkout.</p>
            </div>
          </Reveal>
          <div className="home-setup">
            <div className="home-install">
              <Terminal size={17} aria-hidden="true" />
              <code>ctxflow setup</code>
              <Copy value="ctxflow setup" />
            </div>
            <Link className="home-primary" href="/docs/quickstart">
              Quickstart <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>
      <footer className="home-footer">
        <div className="home-wrap">
          <Brand />
          <p>Open source under Apache 2.0.</p>
          <nav aria-label="Footer">
            <Link href="/docs">Docs</Link>
            <Link href="/docs/reference/cli">CLI reference</Link>
            <a href={repository}>
              GitHub <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
