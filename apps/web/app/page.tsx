import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Database,
  LockKeyhole,
  Settings2,
} from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Brand } from "../components/brand";
import { Copy } from "../components/copy";
import { ThemeMenu } from "../components/header-actions";
import { NightShift } from "../components/home-motion";
import { Icon } from "../components/icons";
import { Header } from "../components/landing-header";
import { BranchExplorer, Workflow } from "../components/workflow-demo";
import { repository } from "../lib/navigation";
import "./home.css";
import "./night-shift.css";
import "./journey.css";

const title = "CtxFlow — Pick up where you left off.";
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
      "Use explicit MCP calls to hand work between T3 Code with Codex and standalone Codex in either direction.",
  },
  {
    slug: "cursor",
    name: "Cursor",
    icon: "cursor",
    status: "Preview",
    detail:
      "IDE and CLI settings have been tested. Live context delivery still needs verification.",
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

function Integrations() {
  return (
    <section id="integrations" aria-labelledby="agents-title">
      <Image
        src="/night-shift/hall.webp"
        className="scenery"
        alt=""
        fill
        unoptimized
      />
      <div className="lane">
        <p className="stop-name">03 / Integrations</p>
        <h2 id="agents-title">
          Choose your <em>next agent.</em>
        </h2>
        <div className="timetable">
          <div className="board-labels" aria-hidden="true">
            <span>Agent</span>
            <span>Channel</span>
            <span>Support</span>
          </div>
          {agents.map(({ slug, name, icon, status, detail }) => (
            <Link href={`/docs/integrations/${slug}`} key={slug}>
              <strong>
                <Icon name={icon} size={25} />
                {name}
              </strong>
              <span className="flap" data-channel={status}>
                {status}
              </span>
              <p>{detail}</p>
              <ArrowUpRight size={19} />
            </Link>
          ))}
        </div>
        <div className="connections">
          <Link className="rail-link" href="/docs/integrations">
            Compare integrations <ArrowRight size={17} />
          </Link>
          <div>
            <span>Beta &amp; previews</span>
            <Command value={`${install}@beta`} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Privacy() {
  return (
    <section id="privacy" aria-labelledby="privacy-title">
      <Image
        src="/night-shift/cabin.webp"
        className="scenery"
        alt=""
        fill
        unoptimized
      />
      <div className="lane">
        <p className="stop-name">04 / Privacy</p>
        <h2 id="privacy-title">
          What stays
          <br />
          <em>on your machine?</em>
        </h2>
        <dl>
          <div>
            <dt>
              <Database size={21} />
              Local storage
            </dt>
            <dd>
              CtxFlow stores records in unencrypted SQLite. Run{" "}
              <code>ctxflow status</code> to find the data directory.
            </dd>
          </div>
          <div>
            <dt>
              <Settings2 size={21} />
              Opt-in capture
            </dt>
            <dd>
              Automatic capture saves filtered activity metadata. It leaves out
              raw prompts, transcripts and file contents.
            </dd>
          </div>
          <div>
            <dt>
              <LockKeyhole size={21} />
              Agent access
            </dt>
            <dd>
              An approved host can send retrieved context to its model provider.
              Review project trust and MCP permissions before connecting.
            </dd>
          </div>
        </dl>
        <Link className="rail-link" href="/docs/reference/local-storage">
          Storage and backups <ArrowRight size={17} />
        </Link>
      </div>
    </section>
  );
}

function GetStarted() {
  return (
    <section id="start" aria-labelledby="start-title">
      <div className="lane">
        <p className="stop-name">05 / Quickstart</p>
        <h2 id="start-title">
          Make your <em>first handoff.</em>
        </h2>
        <p>
          Use Git and Node.js 24.14+ in the 24.x line, or Node.js 26.
          <br />
          Run setup in your checkout and review the changes before approving
          access.
        </p>
        <div className="setup-commands">
          <Command value={install} />
          <Command value="ctxflow setup" />
          <Command value="ctxflow doctor" />
        </div>
        <Link className="action" href="/docs/quickstart">
          Read the quickstart <ArrowUpRight size={18} />
        </Link>
      </div>
      <div className="sunrise">
        <Image src="/night-shift/dawn.webp" alt="" fill unoptimized />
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
          <div className="theme-choice">
            <ThemeMenu /> Docs theme
          </div>
        </div>
        <nav aria-label="Resources">
          <strong>Resources</strong>
          <a href="#privacy">Privacy</a>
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
      <div className="end-line lane">
        <span>CtxFlow</span>
        <a href="#home-main">
          Back to top <ArrowUp size={17} />
        </a>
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
        <NightShift>
          <Command value={install} />
        </NightShift>

        <div className="railway">
          <section id="workflow" aria-labelledby="workflow-title">
            <div className="lane">
              <p className="stop-name">01 / How it works</p>
              <h2 id="workflow-title">
                One decision. <em>Four stops.</em>
              </h2>
              <p>Follow a session timeout from Claude Code to Codex.</p>
              <Workflow />
            </div>
          </section>
          <section id="branches" aria-labelledby="scope-title">
            <Image
              className="scenery"
              src="/night-shift/map.webp"
              alt=""
              fill
              unoptimized
            />
            <div className="lane">
              <div className="map-title">
                <p className="stop-name">02 / Git-aware context</p>
                <h2 id="scope-title">
                  Switch tracks.
                  <br />
                  <em>Keep your place.</em>
                </h2>
                <p>
                  Pick a Git branch to see which decision changes and which
                  project rule travels with you.
                </p>
                <Link
                  className="rail-link"
                  href="/docs/core-concepts#projects-and-branches"
                >
                  Explore Git scope <ArrowRight size={17} />
                </Link>
              </div>
              <BranchExplorer />
            </div>
          </section>
          <Integrations />
          <Privacy />
          <GetStarted />
        </div>
      </main>
      <Footer />
    </div>
  );
}
