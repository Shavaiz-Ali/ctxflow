import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Database,
  GitBranch,
  Layers,
  LockKeyhole,
  Settings2,
  Terminal,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Brand, GitHubMark } from "../components/brand";
import { Copy } from "../components/copy";
import { Exchange } from "../components/home-motion";
import { Icon } from "../components/icons";
import { Header } from "../components/landing-header";
import { MemoryCore, SignalBus } from "../components/memory-core";
import { BranchExplorer, Workflow } from "../components/workflow-demo";
import { repository } from "../lib/navigation";
import "./home.css";

const title = "CtxFlow — Different agents. Same context.";
const description =
  "Keep coding decisions and tasks on your machine. Pick up the same Git branch in Claude Code, Codex, or T3 Code with Codex.";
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

const install = "npm install -g @getctxflow/cli";
const agents = [
  {
    slug: "claude-code",
    name: "Claude Code",
    icon: "claude",
    status: "Stable",
    detail:
      "Capture decisions through MCP and load branch context at startup with approved hooks.",
  },
  {
    slug: "codex",
    name: "Codex",
    icon: "codex",
    status: "Stable",
    detail:
      "Ask Codex to read a handoff or look up a decision through MCP before making the next edit.",
  },
  {
    slug: "t3-code",
    name: "T3 Code",
    icon: "t3",
    status: "Beta",
    detail:
      "A two-way handoff was verified between T3 Code with Codex and standalone Codex using explicit MCP calls.",
  },
  {
    slug: "cursor",
    name: "Cursor",
    icon: "cursor",
    status: "Preview",
    detail:
      "Workspace configuration tested for the IDE and CLI. Live delivery still needs verification.",
  },
  {
    slug: "antigravity",
    name: "Google Antigravity",
    icon: "google",
    status: "Preview",
    detail:
      "Configure workspace MCP and hooks. IDE delivery and model use still need verification.",
  },
];

function Command({ value }: { value: string }) {
  return (
    <div className="install-command">
      <span aria-hidden="true">$</span>
      <code>{value}</code>
      <Copy value={value} />
    </div>
  );
}

function Hero() {
  return (
    <section className="landing-hero" aria-labelledby="promise">
      <div className="lane">
        <div className="pitch">
          <Link href="/docs/changelog" className="announcement">
            <Layers size={15} />
            Multi-agent beta <span>v0.2.0-beta.2</span>
            <ChevronRight size={14} />
          </Link>
          <h1 id="promise">
            Different agents.
            <wbr /> <span>Same context.</span>
          </h1>
          <p>
            Save a decision in Claude Code. Pick it up in Codex.
            <br className="wide-break" /> CtxFlow keeps your context local and
            tied to your Git branch.
          </p>
          <div className="hero-actions">
            <Link href="/docs/quickstart" className="action primary">
              Get started <ArrowRight size={18} />
            </Link>
            <Command value={install} />
          </div>
          <a className="hero-source" href={repository}>
            <GitHubMark /> View on GitHub <ArrowUpRight size={14} />
          </a>
        </div>
        <Exchange>
          <SignalBus />
          <MemoryCore />
        </Exchange>
      </div>
    </section>
  );
}

function Integrations() {
  return (
    <section
      id="integrations"
      className="lane chapter"
      aria-labelledby="agents-title"
    >
      <div className="intro">
        <div>
          <p className="section-label">
            <Layers size={16} /> Integrations
          </p>
          <h2 id="agents-title">Choose your next agent.</h2>
        </div>
        <p>
          Claude Code and Codex work with the stable CLI. Install the beta for
          T3 Code and the two previews.
        </p>
      </div>
      <div className="agent-list">
        {agents.map(({ slug, icon, name, detail, status }) => (
          <Link href={`/docs/integrations/${slug}`} key={slug}>
            <strong>
              <Icon name={icon} size={28} />
              {name}
            </strong>
            <span>{status}</span>
            <p>{detail}</p>
            <ArrowUpRight size={20} />
          </Link>
        ))}
      </div>
      <div className="beta-install">
        <Link className="inline-link" href="/docs/integrations">
          Compare integrations <ArrowRight size={16} />
        </Link>
        <Command value={`${install}@beta`} />
      </div>
    </section>
  );
}

function Privacy() {
  return (
    <section id="privacy" aria-labelledby="privacy-title">
      <div className="lane chapter split">
        <div>
          <p className="section-label">
            <LockKeyhole size={15} /> Privacy
          </p>
          <h2 id="privacy-title">
            Local storage.
            <br />
            Explicit choices.
          </h2>
          <p className="body-copy">
            You decide what to capture, which hosts to connect, and when to
            share a record.
          </p>
          <Link className="inline-link" href="/docs/reference/local-storage">
            Review storage and backups <ArrowRight size={16} />
          </Link>
        </div>
        <dl>
          <div>
            <dt>
              <Database />
              On your machine
            </dt>
            <dd>
              CtxFlow stores records in unencrypted SQLite. Run{" "}
              <code>ctxflow status</code> to find the data directory.
            </dd>
          </div>
          <div>
            <dt>
              <Settings2 />
              Opt-in capture
            </dt>
            <dd>
              Automatic capture saves filtered activity metadata. Raw prompts,
              transcripts, and file contents stay outside automatic capture.
            </dd>
          </div>
          <div>
            <dt>
              <Check />
              Agent access
            </dt>
            <dd>
              An approved host can send retrieved context to its model provider.
              Review project trust and MCP permissions before connecting.
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function GetStarted() {
  return (
    <section
      id="start"
      className="lane chapter split"
      aria-labelledby="start-title"
    >
      <div>
        <p className="section-label">
          <Terminal size={17} /> Quickstart
        </p>
        <h2 id="start-title">Start with one decision.</h2>
        <p className="body-copy">
          Use Git and Node.js 24.14+ in the 24.x line, or Node.js 26. Run setup
          in your checkout, review the proposed edits and approve access in each
          host.
        </p>
        <Link className="action primary" href="/docs/quickstart">
          Try your first handoff <ArrowRight size={17} />
        </Link>
      </div>
      <div className="setup-commands">
        <Command value={install} />
        <Command value="ctxflow setup" />
        <Command value="ctxflow doctor" />
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="landing-footer">
      <div className="lane">
        <div>
          <Brand />
          <p>Open source · Apache 2.0</p>
        </div>
        <nav aria-label="Resources">
          <strong>Resources</strong>
          <Link href="/docs">Documentation</Link>
          <Link href="/docs/integrations">Integrations</Link>
          <Link href="/docs/reference/cli">CLI reference</Link>
        </nav>
        <nav aria-label="Project">
          <strong>Project</strong>
          <a href={repository}>
            GitHub <ArrowUpRight size={14} />
          </a>
          <a href={`${repository}/issues`}>
            Issues <ArrowUpRight size={14} />
          </a>
          <Link href="/docs/changelog">Changelog</Link>
        </nav>
        <nav aria-label="Releases">
          <strong>Releases</strong>
          <a href={`${repository}/releases/tag/v0.1.0`}>Stable · 0.1.0</a>
          <a href={`${repository}/releases/tag/v0.2.0-beta.2`}>
            Beta · 0.2.0-beta.2
          </a>
          <a href="https://www.npmjs.com/package/@getctxflow/cli">
            npm <ArrowUpRight size={14} />
          </a>
        </nav>
      </div>
    </footer>
  );
}

export default function Home() {
  return (
    <div className="landing">
      <a className="skip-link" href="#home-main">
        Skip to content
      </a>
      <Header />
      <main id="home-main" tabIndex={-1}>
        <Hero />
        <section
          id="workflow"
          className="lane chapter"
          aria-labelledby="workflow-title"
        >
          <div className="intro">
            <div>
              <p className="section-label">
                <Terminal size={17} />
                How it works
              </p>
              <h2 id="workflow-title">
                From one session
                <br />
                to the next.
              </h2>
            </div>
            <p>
              Your team agreed on a 15-minute timeout in Claude Code. Before you
              switch to Codex, save that decision on the branch where it
              matters.
            </p>
          </div>
          <Workflow />
        </section>
        <section id="branches" aria-labelledby="scope-title">
          <div className="lane chapter split">
            <div>
              <p className="section-label">
                <GitBranch size={16} />
                Git-aware context
              </p>
              <h2 id="scope-title">
                Switch branches.
                <br />
                Keep the right scope.
              </h2>
              <p className="body-copy">
                Choose a branch to see its decisions alongside the shared
                project rule. Linked worktrees share project rules, while
                independent clones get separate project identities.
              </p>
              <Link
                className="inline-link"
                href="/docs/core-concepts#projects-and-branches"
              >
                Explore Git scope <ArrowRight size={16} />
              </Link>
            </div>
            <BranchExplorer />
          </div>
        </section>
        <Integrations />
        <Privacy />
        <GetStarted />
      </main>
      <Footer />
    </div>
  );
}
