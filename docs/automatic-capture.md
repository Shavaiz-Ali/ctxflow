# Automatic context capture

Hooks store filtered lifecycle metadata. They do not infer all decisions from a conversation. To leave a structured checkpoint, ask the agent to submit the current decision, constraint, blocker, or pending task through `ctxflow_capture_context`. Include a concise `sourceReference` such as an ADR, task identifier, or permitted file path, and choose project, branch, or session scope. Use `ctxflow_create_snapshot` after recording the evidence. Local MCP access and scope are governed by the project configuration and the host's approval.

Reuse the same stable source reference when deliberately revising a decision or task in the same scope. Startup prefers the most recent entry in that series. Manual queries can still inspect the earlier evidence. Records from another checkout commit carry a historical marker. Their presence does not establish that the decision remains implemented.

CtxFlow installs project hooks for Claude Code and Codex. With capture enabled, supported hooks record structured activity in the same local SQLite database used by the CLI and MCP. The next session on the same branch receives relevant saved evidence at the host's documented SessionStart point.

## Connect a project

Run these commands from the checkout where you use your agent.

```sh
ctxflow init
ctxflow connect --all
ctxflow capture enable
ctxflow integrations
```

`connect claude-code` and `connect codex` install one integration. Review the preview and confirm interactively, or use `--yes` to approve in a script. CtxFlow inspects the executable and current configuration before previewing. You can prepare configuration before installing the agent. The installation record contains the managed entries needed to reverse the change. JSON may be reformatted. Codex's unrelated TOML is preserved as written.

| Provider    | Project files                              | Supported lifecycle hooks                                                                                  |
| ----------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Claude Code | `.claude/settings.local.json`, `.mcp.json` | SessionStart, SessionEnd, UserPromptSubmit, Stop, PostToolUse, PostToolUseFailure, PreCompact, PostCompact |
| Codex       | `.codex/hooks.json`, `.codex/config.toml`  | SessionStart, SessionEnd, UserPromptSubmit, Stop, PostToolUse, PreCompact, PostCompact                     |

Restart your host after connecting, accept its project trust prompt, and approve the CtxFlow MCP server if prompted. In Codex, review and trust the managed commands with `/hooks`, then start a new session or resume an existing one. Use a current provider build that supports the configured hook events, Claude's command `args`, and Codex's Windows command override on Windows. The installed commands contain absolute paths to your Node executable, CtxFlow build, checkout, and data directory. Keep these machine-specific changes local and reconnect if those paths change. Linked worktrees share capture policy and storage, and need their own project hook installation.

See [Claude Code hooks](https://code.claude.com/docs/en/hooks) and [Codex hooks](https://learn.chatgpt.com/docs/hooks).

## What gets recorded

- Each supported session and turn boundary records a local receipt with provider, internal session ID, checkout branch and worktree, HEAD commit, and observed and received timestamps. A Stop receipt indicates the host reported the turn finished.
- Claude edits can contribute relative paths and a host-reported tool outcome. Codex patch headers can contribute relative paths with unconfirmed results. Exact allowlisted commands such as `pnpm test`, `cargo build`, and `git status` contribute only operation type and a result when the host supplies a structured exit code or a failure hook. Arbitrary shell commands and unstructured results are omitted. A successful tool report does not verify the resulting worktree.
- Checkpoints reuse existing evidence IDs and are saved at turn, compaction, and end boundaries when branch evidence or the commit changes. Tool activity can refresh the checkpoint on a 30-second debounce. Earlier checkpoints remain available. A session without an end hook is marked interrupted during a later startup after 24 hours without a recorded event. A checkout or worktree change affects each new receipt, while existing receipt attribution is retained.
- Sessions with native tool or turn IDs deduplicate by provider session, event type, and hashed ID. When IDs are absent, repeated observations without a timestamp use the same checkout, safe metadata, and a ten-second receive bucket. Identical real events can share a bucket. Delayed deliveries do not rewind session activity or reopen an ended session.
- Submit architectural decisions, constraints, and tasks with the existing MCP capture tool or manual CLI capture. Use the same `sourceReference` for updates to a task within the same scope. Startup prefers the latest status, while history keeps the old evidence. Distinct statuses for identical unreferenced task text are marked as conflicting.

## What a new session receives

Startup and supported resume hooks select shared project entries, current-branch evidence, and entries scoped to the current session. Detached HEAD gets shared context and matching session evidence. Evidence stays on its original recorded branch when branch identity is uncertain. Use explicit branch selection in the CLI or MCP to inspect other history.

Constraints, pending tasks, decisions, observed progress, and blockers rise above routine activity. Each item keeps its record ID, capture time, scope, source, and evidence status. CtxFlow uses UTF-8 bytes divided by four as a rough estimate, starts at 2,500 approximate tokens, and caps startup text at 9,500 bytes to avoid oversized hook output. Omitted records are indicated with example IDs. Use MCP to retrieve more detail.

```sh
ctxflow config set context.maxTokens 1800
ctxflow records --json
ctxflow checkpoints --branch master --json
ctxflow context --branch master
ctxflow capture status
```

## Privacy and removal

Capture is disabled by default and scoped to the registered project. CtxFlow discards prompt and response text, diff bodies, tool output, environment values, and transcript paths. It excludes credential-shaped metadata and paths such as `.env`, private keys, dependency directories, and build artifacts before automatic persistence. The startup filter also omits common secret patterns from explicitly authored evidence. Pattern checks cannot recognize every secret. Avoid placing credentials in explicit context or source references. Context shown to a coding agent is provided to that agent under its normal data settings.

`ctxflow capture disable` stops hook recording and startup context. Existing records remain available. `ctxflow disconnect <provider>` previews removal of managed configuration from this worktree. It preserves unrelated entries and leaves edited managed entries for manual review. `ctxflow forget <entry-id>` previews a logical redaction. The record and linked automatic facts disappear from evidence views while snapshots and checkpoints retain the reference ID. Old backups, SQLite pages, exported files, and previously supplied agent context may still contain the data.

## Refresh while sessions are open

Phase 4 reuses the installed UserPromptSubmit hooks to deliver newer evidence to running sessions. Run `ctxflow init` after upgrading to apply the additive database migration. Use `ctxflow sync pause` to pause refresh while leaving capture available. [Live synchronization guide](live-synchronization.md)

## Hook time and diagnostics

The hook uses a dedicated launcher and loads persistence only after accepting the provider's bounded input. A missing input, an oversized payload, or a storage failure yields a brief diagnostic, and the provider can continue. Set `CTXFLOW_HOOK_PROFILE=1` for local timing-only stderr output. [Benchmark and candidate installation](release.md)

## Troubleshooting and manual verification

1. Run `ctxflow integrations` and `ctxflow capture status`. Confirm you are in the expected worktree and that project capture is enabled.
2. Start Claude Code on a disposable branch. Make an edit and submit a decision and pending task through `ctxflow_capture_context` in MCP. Use `scope: "branch"` to share evidence across agent sessions and `taskState: "pending"` for the task. End a turn. Check `ctxflow records` and `ctxflow checkpoints` for the edit, session, and branch.
3. Open Codex on the same branch, review `/hooks`, then start a fresh session. Ask it to report the saved decision and pending task. Run an allowlisted command such as `pnpm test` and reopen Claude Code to check the reverse direction.
4. Switch branches and start a fresh session. Confirm shared constraints are available and inspect earlier evidence explicitly with `ctxflow context --branch <previous-branch>`.
5. If configured hooks are missing or edited, inspect the project's agent configuration. If installation was interrupted, rerun `connect` or `disconnect` to repair the pending managed configuration. Run `ctxflow agent config <provider>` if you only need the existing MCP configuration preview.

## Phase 3 verification on Windows

The [Phase 5 verification record](phase-5-verification.md) covers the later Claude Code and Codex runs.

- Codex CLI 0.174.0-alpha.17 discovered all seven configured hooks. After approving them through its normal hook review in a disposable project, an offline run recorded session start and end and both turn boundaries. A loopback Responses fixture received the saved decision in the actual Codex model input. The nested Windows sandbox could not start the shell command in a separate tool test. Tool and compaction translation coverage comes from the configured hook subprocess fixtures.
- Claude Code's executable was unavailable. The automated tests call the installed Claude hook commands with documented representative payloads, then use the real MCP stdio server to share evidence between both providers' configured clients.
- The capture path runs with both daemons stopped. The Node compatibility daemon remains the default. Rust formatting passed locally. Native build, test, and Clippy stopped because the MSVC linker was unavailable. CI requires a native binary for its IPC tests across the platform matrix. No hosted CI result was verified for this change.

### Local performance sample

On Windows with Node.js 26.3.1 and a small temporary Git repository, ten automatic session-end checkpoints took 2.1–4.2 ms inside the transaction, with a median of 2.9 ms. This measures the checkpoint lookup, evidence selection, and writes. A separate 12-delivery sample ran the generated Windows hook commands with recorded-shape inputs.

| Sample                                                           | Observed value                                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Startup restoration, including PowerShell, Node, Git, and SQLite | Median 2.88 s, range 2.39–4.01 s                                                                |
| New tool receipt                                                 | Median 2.24 s, range 1.89–2.37 s                                                                |
| Duplicate tool receipt                                           | Median 2.74 s, range 2.09–3.37 s. The duplicate avoided an additional receipt and evidence row. |
| Peak resident memory per Node hook worker                        | 187–202 MiB                                                                                     |
| Query and decode up to 50 receipts                               | 0.33 ms mean across 100 local reads                                                             |

These are samples from one Windows workstation. Shell and process launch costs affect the wall time, and short SessionEnd deadlines can make interruption recovery necessary on a busy machine.

Run `CTXFLOW_MEASURE=1 pnpm exec vitest run tests/phase3.test.ts --maxWorkers=1 --reporter=verbose` on POSIX, or set `$env:CTXFLOW_MEASURE = '1'` before the equivalent command on PowerShell. The test prints hook wall time, peak Node worker RSS, and the average time for 100 local receipt queries.
