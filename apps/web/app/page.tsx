import {
  ArrowDown,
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
import { KineticHero } from "../components/kinetic-hero";
import { Header } from "../components/landing-header";
import { MemoryCore, SignalBus } from "../components/memory-core";
import { BranchExplorer, Workflow } from "../components/workflow-demo";
import { repository } from "../lib/navigation";
import "./home.css";

const title = "CtxFlow — Switch agents. Keep context.";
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
    <>
      <section className="landing-hero" aria-labelledby="promise">
        <KineticHero
          announcement={
            <Link href="/docs/changelog" className="announcement">
              <span>Beta</span> Multi-agent support <ChevronRight size={15} />
            </Link>
          }
        >
          <p>
            CtxFlow saves decisions and tasks on your machine, scoped to your
            Git branch. Pick up in Codex where you left off in Claude Code.
          </p>
          <div className="hero-actions">
            <Link href="/docs/quickstart" className="action primary">
              Get started <ArrowRight size={18} />
            </Link>
            <a className="hero-source" href={repository}>
              <GitHubMark />
              View on GitHub
            </a>
          </div>
          <Command value={install} />
        </KineticHero>
        <div className="hero-index lane">
          <a href="#handoff" className="explore">
            <ArrowDown size={16} />
            See it in action
          </a>
          <div className="host-links">
            {agents.map(({ slug, name, icon, status }) => (
              <Link
                key={slug}
                href={`/docs/integrations/${slug}`}
                title={`${name} · ${status}`}
              >
                <Icon name={icon} size={20} />
                {name}
              </Link>
            ))}
          </div>
        </div>
      </section>
      <section id="handoff" className="demo-band" aria-labelledby="demo-title">
        <div className="lane">
          <p className="section-label">
            <Layers size={16} />
            Interactive example
          </p>
          <h2 id="demo-title">
            One branch. <span>Two agents.</span>
          </h2>
          <p className="body-copy">
            Save a decision in Claude Code. Pick it up in Codex.
          </p>
          <Exchange>
            <SignalBus />
            <MemoryCore />
          </Exchange>
        </div>
      </section>
    </>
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
          <h2 id="agents-title">
            Choose your <span>next agent.</span>
          </h2>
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

// Adjacent curves meet at the same two endpoints. The scroll timeline draws
// them as a single ribbon without a second canvas or another animation loop.
function Threads() {
  return (
    <svg
      className="threads"
      aria-hidden="true"
      viewBox="0 0 540 150"
      fill="none"
    >
      {Array.from({ length: 36 }, (_, i) => {
        const r = i / 35;
        const line = `M -2 84 C 98 ${68 - r * 49}, 120 ${-46 + 182 * r}, 252 ${70 + 30 * r} S 404 ${146 - 176 * r}, 542 68`;
        return <path key={line} d={line} pathLength={1} />;
      })}
    </svg>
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
            <span>Explicit choices.</span>
          </h2>
          <p className="body-copy">
            You decide what to capture, which hosts to connect, and when to
            share a record.
          </p>
          <Link className="inline-link" href="/docs/reference/local-storage">
            Review storage and backups <ArrowRight size={16} />
          </Link>
          <Threads />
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
        <h2 id="start-title">
          Start your <span>first handoff.</span>
        </h2>
        <p className="body-copy">
          Use Git and Node.js 24.14+ in the 24.x line, or Node.js 26. Run setup
          in your checkout, review the proposed edits and approve access in each
          host.
        </p>
        <Link className="action primary" href="/docs/quickstart">
          Read the quickstart <ArrowRight size={17} />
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
      <div className="signoff lane" aria-hidden="true">
        <span>CtxFlow</span>
        <svg aria-hidden="true" viewBox="0 0 120 120" fill="none">
          <rect x="6" y="42" width="72" height="72" rx="18" />
          <rect x="42" y="6" width="72" height="72" rx="18" />
        </svg>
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
                One decision.
                <br />
                <span>Four steps.</span>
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
                New branch.
                <br />
                <span>New context.</span>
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
