# CtxFlow quickstart

CtxFlow restores recorded decisions, constraints, and tasks when you switch between Claude Code and Codex. It also delivers scoped updates at the next supported prompt boundary.

## Install a private beta candidate

Install Git, Node.js 24.14 or later in the Node 24 line or Node.js 26, and either supported coding agent. Use the npm tarball for your OS and CPU from a verified CI run. Native tarballs include the Rust executable and require no Rust build tools.

```sh
npm install --global --ignore-scripts ./ctxflow-cli-0.1.0.tgz
ctxflow --version
```

The intended registry name is `@ctxflow/cli`. Use the tarball until that package is published. [Verify a candidate](release.md)

## Start in your project

```sh
cd my-project
ctxflow setup
```

Choose Claude Code, Codex, or both. Setup registers the project and previews the project files it will change. Approve those edits and, separately, choose whether to enable automatic capture. Automated setup can explicitly grant both permissions with `ctxflow setup --all --yes --capture`. Omit `--capture` to keep the existing setting in an automated run.

In Codex, review **/hooks** and trust the project hooks. In Claude Code, review workspace trust and approve the project MCP server when prompted. Start a fresh agent session after reviewing approvals. `ctxflow integrations` reports the managed configuration and leaves approval to the host.

## Check continuity

```sh
ctxflow doctor
ctxflow capture decision "Keep token refresh in the server" --reference ADR-001 --scope branch
ctxflow sessions
ctxflow sync status
```

In the other agent, open the same Git branch and check for the saved decision at startup. If the agent is already running, submit a new prompt. Use `ctxflow context` to inspect the evidence directly. Use project scope for constraints shared across branches.

Start `ctxflow daemon start` in a separate terminal for IPC watches. Capture and restoration work through SQLite while the daemon is stopped. Native packages select Rust. If Windows application control blocks the executable, use `ctxflow daemon start --node`. The same CLI flags apply on Windows PowerShell, Linux, and macOS. [Troubleshooting and rollback](release.md)

## Inspect or remove data

Run `ctxflow status` for the local SQLite directory and `ctxflow context --json` for record IDs. Use `ctxflow forget <entry-id>` and confirm removal. Use `ctxflow capture disable` to stop automatic capture or `ctxflow disconnect --all` to remove managed integrations while keeping saved context. For support, inspect `ctxflow doctor --report` before sharing it. [Local storage and privacy](security.md)
