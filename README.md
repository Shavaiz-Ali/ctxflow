# CtxFlow

**Your context. Every agent.**

CtxFlow is a local-first context store for AI coding agents. Work across Claude Code, Codex, and other clients can span separate histories. CtxFlow gives those clients a shared place to read project decisions, tasks, constraints, and handoff notes.

## What CtxFlow does

- Initialize a project, check its registration, and diagnose local setup from the `ctxflow` command.
- Store typed context, events, snapshots, and handoff records in local SQLite. The TypeScript context engine provides deterministic ingestion, filtering, and duplicate detection.
- Inspect tracked branches and session activity without switching Git branches.
- Capture decisions, tasks, constraints, progress, issues, file changes, and handoff notes from the CLI or MCP.
- Save branch snapshots and handoffs, then resume from the current branch, an explicit branch, or a handoff ID.
- Coordinate local clients through a shared daemon or work directly with SQLite.
- Detect Claude Code and Codex executables and project-level CtxFlow MCP configuration.

Git linked worktrees share a project and retain separate worktree identities. After you opt in, supported Claude Code and Codex hooks record bounded activity and load relevant saved context on session startup.

## Install from npm

Use Git and Node.js 24.14+ on the 24.x line or Node.js 26. Choose one channel. The default `npm install -g @getctxflow/cli` installs 0.1.0 for Claude Code and Codex. To use the published multi-agent beta, run

```sh
npm install -g @getctxflow/cli@0.2.0-beta.2
ctxflow --version
```

The moving `@beta` channel also tracks beta releases. Only the T3 Code with Codex ↔ standalone Codex path has verified T3 handoff evidence. Cursor and Google Antigravity remain previews. Verified native packages prefer Rust on Windows x64, macOS x64/ARM64 and Linux x64/ARM64. Use `ctxflow daemon start --node` for explicit Node compatibility. Windows binaries are unsigned.

Run `ctxflow setup` in your checkout, review host approvals, then run `ctxflow doctor`. [Upgrade, cleanup and reinstall](docs/quickstart.md#upgrade-disconnect-or-uninstall) · [Backup and recovery](docs/security.md#validate-a-sqlite-backup)

## Develop from source

Use Node.js 26 LTS or Node.js 24.14 or later on the 24.x line, and pnpm 11.25.0. From this checkout, run:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm ctxflow --help
pnpm ctxflow --version
pnpm ctxflow init
pnpm ctxflow status
pnpm ctxflow doctor
pnpm ctxflow branches
pnpm ctxflow context -b main --history
```

To target another project after building, run the executable from that project's directory:

```sh
node "/absolute/path/to/ctxflow/apps/cli/dist/bin.js" init
node "/absolute/path/to/ctxflow/apps/cli/dist/bin.js" status
```

Use `npm install -g @getctxflow/cli` to install the currently published version from the `latest` dist-tag. [Installation guide](docs/quickstart.md)

### Find evidence for a task (unreleased)

From a built source checkout, try `pnpm ctxflow context --query "rotate cookies" --file src/auth.ts --explain`. Use `--ranked` alone for a short overview. The read-only MCP equivalent is `ctxflow_retrieve_context`. Both work offline and leave live delivery untouched. See [examples and limits](docs/development.md#ranked-retrieval-unreleased).

## Connect Claude Code and Codex

Cursor and Google Antigravity have workspace integration previews. T3 Code can connect through project-scoped MCP settings. [Additional environments](docs/phase-8-integrations.md) · [Verification matrix](docs/phase-8.1-verification.md)

Run `ctxflow setup` to register the worktree, select agents, preview configuration changes, and decide whether to enable automatic capture. Use `ctxflow setup --all --yes --capture` when an automated setup has permission for both actions. [Quickstart](docs/quickstart.md)

From the project you want to connect, run:

```sh
ctxflow init
ctxflow connect --all
ctxflow capture enable
ctxflow integrations
```

Review and approve the project changes. Open Codex's `/hooks` review, trust the CtxFlow hooks, and start a fresh session. Claude Code may prompt to approve the MCP server. Use `ctxflow records` and `ctxflow checkpoints` to inspect capture, and `ctxflow capture disable` to pause it. [Setup, privacy, and verification](docs/automatic-capture.md)

## Synchronize running sessions

After connecting both agents, keep them open on the same branch and record a decision or task through the CLI or MCP. The other agent receives a bounded update when its next prompt is submitted.

```sh
ctxflow sessions
ctxflow sync status
ctxflow sync events
ctxflow sync conflicts
```

Start the local daemon to use IPC subscriptions. Automatic prompt refresh and manual pull also work directly from SQLite. [Live synchronization guide](docs/live-synchronization.md) · [Native verification and release gates](docs/native-ci.md)

## Make a handoff

Run these commands within the project using the built CLI:

```sh
ctxflow init
ctxflow agent config claude-code
ctxflow agent config codex
ctxflow capture decision "Use Auth.js for OAuth" --source manual --reference ADR-001
ctxflow capture task "Implement session refresh" --task-state pending
ctxflow snapshot
ctxflow handoff --to codex
ctxflow resume --handoff <handoff-id>
```

Merge the printed MCP entries into each host's project configuration. In Claude Code, call `ctxflow_capture_context` and `ctxflow_create_handoff`. In Codex, use `ctxflow_resume_context` or pass the returned handoff ID to `ctxflow_get_handoff`. Both clients use the same SQLite records. Run `ctxflow resume -b master` to inspect a tracked branch without checking it out. [MCP configuration and options](docs/development.md#mcp-setup)

## Development and architecture

`apps/cli` handles setup and branch inspection. `crates/ctxflow-daemon` coordinates live local clients. `crates/ctxflow-ipc` implements the wire contract. The TypeScript packages retain SQLite migrations and durable writes.

```sh
pnpm dev
pnpm ctxflow daemon stop
pnpm test
pnpm typecheck
pnpm lint
pnpm format
```

Rust and a platform C compiler are needed only for building the native daemon from source. Run the stop command from another terminal using the same data directory. Capture, snapshots, handoffs, and resume work with the daemon stopped. See [development](docs/development.md) for MCP setup and [architecture](docs/architecture.md) for package boundaries and data flow.

## Privacy and contributing

Project configuration lives in `.ctxflow/project.json`. The app data directory reported by `ctxflow status` contains SQLite and daemon files. CtxFlow uses local storage and IPC, with zero telemetry or cloud communication. An MCP host can pass returned context to its model provider under the host's own settings. See the [security model](docs/security.md) and [roadmap](docs/roadmap.md).

Use `ctxflow branches`, `ctxflow records`, `ctxflow checkpoints`, and `ctxflow sessions` to inspect local activity. Use `ctxflow doctor --report` to generate redacted support information without uploading anything. [Quickstart and recovery](docs/quickstart.md)

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and pull request expectations.

Licensed under the [Apache License 2.0](LICENSE).
