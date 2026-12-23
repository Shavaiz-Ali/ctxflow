# CtxFlow v0.2.0-beta.3 — Reliability and Intelligent Context Retrieval

Save a decision in one coding agent and look it up from another by task or file. Existing `ctxflow context` commands keep their chronological output. Ranked retrieval is opt-in.

## Phase 9 — Reliability and recovery

- **Disconnect safely.** If an edited hook or MCP entry prevents cleanup, CtxFlow preserves the edit, disables managed hook processing, and exits with status 1. Review the remaining entry and retry disconnect. A manually configured server can still run independently.
- **Check setup.** Review proposed changes with `ctxflow setup`. Use `ctxflow integrations` to check ownership and `ctxflow doctor` to diagnose inaccessible storage, missing dependencies, or configuration that changed after installation.
- **Protect existing data.** Migration checks reject unsupported newer schemas before changing journal mode. A source-only backup helper checks SQLite integrity and foreign keys in a separate copy. There is no automatic restore.
- **Upgrade and reconnect.** Reinstalling at the same location keeps existing launch paths. Diagnostics flag paths that need attention after a move. A failed live delivery can be retried without advancing the acknowledgment cursor past the pending offer.
- **Recover a release.** Publication checks run under a package-wide lock. A retry verifies registry integrity and provenance before completing missing GitHub assets. It cannot resubmit the same package or move a newer beta channel backward.

## Phase 10 — Intelligent context retrieval

From a configured checkout, try a task with a file hint.

```sh
ctxflow context --query "rotate cookies" --file src/auth.ts --explain --max-tokens 1024 --json
```

Use `ctxflow context --ranked` for an overview. The MCP tool `ctxflow_retrieve_context` uses the same reader. Pass `{"query":"rotate cookies","files":["src/auth.ts"],"explain":true,"maxTokens":1024}` for the equivalent request.

- Shared project rules remain available across linked worktrees. Branch evidence stays on its branch. Session evidence requires the matching session and checkout, with provider checks for bound clients. Independent projects stay separate.
- Exact duplicates share a slot. Source IDs and verification details preserve attribution within the budget. Use `--reference "supersedes:<decision-uuid>"` on a new decision to retire a visible decision in the same scope from ranked results. History is preserved.
- Divergent active decisions sharing a scoped reference can carry `possibleConflict`. Review both before acting. The flag does not decide which statement is correct.

**Limits.** Matching is lexical. Without hints, the reader considers the 32 most recent entries per eligible category and scope. Hints can add up to 16 older matches within 512 rows per category and scope. Older evidence or replacement links may fall outside this window. Token budgets estimate compact JSON at four bytes per token. Increase the budget for abbreviated entries, or page full history with `ctxflow context --json --limit 30 --offset 0` and advance the offset by 30. Keep `--session <uuid>` when inspecting session evidence at detached HEAD.

## Install or upgrade

Use Git and Node.js 24.14 or newer in the 24.x line, or Node.js 26. Native packages cover Windows x64, Linux x64 and ARM64, and macOS x64 and ARM64.

1. Before upgrading from 0.1.0 or 0.2.0-beta.2, run `ctxflow status` and note the data directory. Close connected hosts, stop any running daemon with `ctxflow daemon stop`, and [verify a separate SQLite backup](https://github.com/Shavaiz-Ali/ctxflow/blob/master/docs/security.md#validate-a-sqlite-backup). Save your project and provider configuration separately.
2. After publication, install this exact version at the same npm prefix. For pre-release testing, use the verified local archive `./getctxflow-cli-0.2.0-beta.3.tgz` in place of the package specifier. The unqualified npm install follows `latest`.

```sh
npm install -g --ignore-scripts @getctxflow/cli@0.2.0-beta.3
ctxflow --version
```

3. In your checkout, run `ctxflow setup` for a new connection, then `ctxflow integrations` and `ctxflow doctor`. Review host permissions before restarting your agents. The database stays at schema 5 and records retain format 3.

## Rollback and troubleshooting

**Rollback from beta.3**

1. Close connected hosts, stop the daemon and preserve the current data and provider files separately. Create a verified working copy of the matching pre-upgrade snapshot in a new private directory. Never work directly on the backup or overwrite the original database.
2. In a dedicated shell, set `CTXFLOW_DATA_DIR` to the working copy’s absolute path. Check `ctxflow status`, `ctxflow context` and `ctxflow integrations` in each affected worktree. Existing host settings can still point to the original directory.
3. With beta.3 still installed and the working copy selected, review and run `ctxflow disconnect --all` in each affected worktree. Resolve preserved edits and retry any incomplete cleanup before proceeding. Review manually configured servers separately in each host.
4. Reinstall the matching prior version with `npm install -g --ignore-scripts @getctxflow/cli@0.2.0-beta.2` or pin `0.1.0` for that baseline. Arbitrary schema downgrades are unsupported.
5. From the same shell, run `ctxflow setup` for each intended host in each worktree. Check that launch settings point to the working copy, run `ctxflow doctor`, then restart the hosts and review permissions. Keep using the selected data directory in future CLI sessions.

**Troubleshooting**

- **Changed launch paths.** Review `ctxflow doctor --report` before sharing it. In each affected checkout, review `ctxflow disconnect --all`, reconcile any preserved edits, then run `ctxflow setup`. Manage manually exported connections in the host itself.
- **Native startup.** Windows binaries are unsigned. Platform signing and macOS notarization are separate from package integrity. If local policy blocks the native runtime, stop any running daemon and use `ctxflow daemon start --node`.

## Privacy and integrations

SQLite storage is local and unencrypted. Automatic capture is opt-in and filters activity metadata. Approved hosts can send retrieved evidence to their model providers. A successful tool response does not establish that a model used it.

Claude Code and Codex remain supported. T3 Code verification covers explicit MCP handoffs between T3 with Codex and standalone Codex. Cursor and Google Antigravity remain previews. [Host verification](https://github.com/Shavaiz-Ali/ctxflow/blob/master/docs/phase-8.1-verification.md) · [Retrieval measurements](https://github.com/Shavaiz-Ali/ctxflow/blob/master/docs/phase-10-verification.md) · [Report an issue](https://github.com/Shavaiz-Ali/ctxflow/issues)
