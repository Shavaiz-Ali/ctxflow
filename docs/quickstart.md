# CtxFlow quickstart

CtxFlow restores recorded decisions, constraints, and tasks when you switch between Claude Code and Codex. It also delivers scoped updates at the next supported prompt boundary.

## Install from npm

Use Git and Node.js 24.14+ on the 24.x line or Node.js 26. Choose one channel. The default `npm install -g @getctxflow/cli` installs 0.1.0 for Claude Code and Codex. To use the published multi-agent beta, run

```sh
npm install -g @getctxflow/cli@0.2.0-beta.2
ctxflow --version
```

The moving `@beta` channel also tracks beta releases. Only the T3 Code with Codex ↔ standalone Codex path has verified T3 handoff evidence. Cursor and Google Antigravity remain previews. Verified native packages prefer Rust on Windows x64, macOS x64/ARM64 and Linux x64/ARM64. Use `ctxflow daemon start --node` for explicit Node compatibility. Windows binaries are unsigned.

## Start in your project

```sh
cd my-project
ctxflow setup
```

Select a provider or all managed providers for your version. Declining edits still leaves local registration and SQLite initialization in place. Setup registers the project and previews the project files it will change. Approve those edits and, separately, choose whether to enable automatic capture. Automated setup can explicitly grant both permissions with `ctxflow setup --all --yes --capture`. Omit `--capture` to keep the existing setting in an automated run.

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

## Upgrade, disconnect or uninstall

1. In each checkout, run `ctxflow status` and `ctxflow integrations`. Note the effective data directory. Save a validated backup before upgrading or removing data.
2. Optionally run `ctxflow capture disable` once per project. This affects every linked worktree. Close active agent sessions.
3. While the CLI is installed, run `ctxflow disconnect --all` separately in **each intended worktree**. Review the proposed edits. Remove manually configured servers, including T3 Code exports, through host settings. Restart the hosts.
4. Check `ctxflow sync status`. One daemon can coordinate several projects in this directory. Coordinate with other clients, then run `ctxflow daemon stop` for that directory if it is running.
5. Remove the global package.

```sh
npm uninstall -g @getctxflow/cli
```

npm removal leaves SQLite, project registration and any remaining provider settings in place. If you already removed the CLI, reinstall the intended version and point it at the same data directory. Inspect integrations before starting agents. A same-prefix upgrade normally keeps commands valid. If Node or the package moved, disconnect the old managed entries, reconnect with `ctxflow setup`, review trust and start fresh sessions. Check `ctxflow doctor`.

**Unreleased cleanup changes.** Partial disconnect exits 1, disables managed hook processing and retains the pending record. Review the preserved hook or MCP entry, remove it manually or restore its original value and retry disconnect. Edited commands and running servers may still run outside CtxFlow. A missing ownership record requires manual review. Older releases can lose that record after preserving an edit.

[Validate a backup](security.md#validate-a-sqlite-backup)
