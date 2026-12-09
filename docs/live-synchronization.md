# Live synchronization

CtxFlow refreshes Claude Code and Codex at the next submitted prompt. The Phase 3 hooks are reused. Update to the current build and run `ctxflow init` to apply schema v5 to an existing database. Restart the provider if it already has an older installation loaded. Each linked worktree needs its own connection, while consent and pause state apply to the entire registered project.

```sh
ctxflow init
ctxflow connect --all
ctxflow capture enable
ctxflow daemon start
```

Review project changes and the host trust prompts. In Codex, review the hooks through `/hooks`. The daemon is helpful for subscribers, and the hook can still refresh directly from SQLite while the daemon is stopped.

## Try it with two running sessions

1. Open Claude Code and Codex on the same branch after approving their hooks. Keep both sessions open.
2. Ask Claude Code to use `ctxflow_capture_context` for a decision with `scope: "branch"`. Use `scope: "project"` for shared constraints.
3. Run `ctxflow sessions` and `ctxflow sync status`. Pending context appears against the receiving session.
4. Submit a new Codex prompt. The documented `UserPromptSubmit` hook returns the new evidence with its original identifiers and provenance. Repeat in the other direction by recording progress in Codex and submitting a new Claude prompt. Use a supported current release of each provider. [Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Codex hooks](https://learn.chatgpt.com/docs/hooks)

The hook leaves current model requests alone and respects automatic capture consent and `ctxflow sync pause`. When using a host with the hook unavailable, call `ctxflow_sync_status`, `ctxflow_sync_pull`, and `ctxflow_sync_ack` through MCP, or use the CLI equivalents. Re-enabling with `ctxflow sync resume` continues existing cursors. The top-level `ctxflow resume` still retrieves handoffs.

```sh
ctxflow sessions --json
ctxflow sync status
ctxflow sync events --branch main
ctxflow sync events --watch --session <session-id> --after <sequence>
ctxflow sync pull --session <session-id>
ctxflow sync ack <offer-id> --session <session-id>
ctxflow sync conflicts
ctxflow sync dismiss <warning-id>
ctxflow sync pause
ctxflow sync resume
```

## Sessions, subscriptions, and replay

Each observed hook refreshes a project-scoped lease with its current branch, worktree, HEAD, provider, and activity. A five-minute inactivity mark displays idle. The lease defaults to 30 minutes. Set its duration for future observations with `ctxflow sync lease <seconds>`. A clean end marks the session ended. An expired lease displays stale. Hooks do not reliably expose the provider's process ID, so CtxFlow does not infer a process identity from a shell wrapper.

A subscription is a bounded, one-shot v1 IPC watch on an active session's observed project and checkout. It returns up to 12 event IDs, sequences, and change types. After committing a context change, the TypeScript writer pulses an owner-private wake file when a daemon is available. The daemon also observes SQLite file changes. It reads the committed log on wake and rechecks by the wait deadline if a signal is missed. Closing the socket cancels the watch. Reconnect with the last observed sequence to get missed notices. Foreign or expired sessions are rejected. Use explicit `--branch` on a history read or manual pull to inspect another branch. Worktrees on different branches receive their own branch evidence and shared project evidence. Notices omit evidence bodies.

SQLite assigns monotonically increasing event sequences. A notice signals a commit and leaves the cursor unchanged. Automatic refresh ranks and coalesces a bounded batch at prompt submission. A cursor advances after the adapter writes the hook response to the host pipe. That confirms local transport exposure. The provider may discard output if interrupted, and the hook does not observe model consumption or subsequent action. MCP and CLI pulls return an offer ID with a separate acknowledgement. An interrupted delivery may be replayed. Reconnects and daemon restarts preserve cursors. A branch switch selects that branch's cursor. A shared event may appear once per branch.

The live replay window contains the latest 5,000 context changes per project. An older cursor receives an explicit gap indicator and a bounded recent refresh. Use history tools for older evidence. The existing audit log, snapshots, checkpoints, and handoffs keep their history. An acknowledged cursor can jump over private, duplicate, or filtered items because those items require no exposure. Automatic prompt delivery stops when capture is disabled. Explicit IPC watches and manual history reads remain available.

## Conflict warnings and privacy

`ctxflow sync conflicts` lists potential same-branch overlapping edits from active or idle sessions, opposing recorded states for an explicitly referenced task, changes in the session's branch, and differing recorded HEAD commits. The warning lists evidence identifiers, session/provider attribution, and timestamps. These signals warrant review. They cannot determine whether edits conflict semantically or predict a Git merge. `ctxflow sync dismiss` acknowledges a warning without touching files or evidence. Use `--all` to include acknowledged warnings still supported by the current evidence.

Automatic refresh uses the capture secret filter and a byte budget. It omits raw prompts, transcripts, tool output, and unrelated branch evidence. Treat returned context as untrusted project data. SQLite and IPC remain local. A coding agent can send delivered context to its model under the host's own settings.

## Benchmarks and native verification

Run `pnpm build` and `node tests/bench-live.ts 8` to profile the generated hook command, component startup costs, committed event-to-notice latency, indexed replay, cursor acknowledgement, and checkpoint aggregation against a disposable Git repository. The command reports workstation p50 and p95 values. Launch time and platform conditions affect the result.

Phase 5 adds stage-level timing and an independently installed release smoke test. See the [release guide](release.md) for the most recent cold and warm profiling workflow, supported package layout, and native cutover status.

### Windows measurements

Six samples per operation on Windows with Node.js 26.3.1 used the same benchmark harness. The final run overlapped a regression run, so process-launch numbers reflect workstation contention.

| Operation                                    | Final p50 | Final p95 |
| -------------------------------------------- | --------: | --------: |
| Generated Codex startup hook from PowerShell |  3,300 ms |  5,814 ms |
| Empty PowerShell launch                      |    722 ms |  1,444 ms |
| Empty Node launch                            |    187 ms |    241 ms |
| Node plus hook dependencies                  |  1,837 ms |  2,750 ms |
| Checkout inspection                          |    343 ms |    748 ms |
| SQLite open and schema check                 |   4.37 ms |   9.40 ms |
| Context event persistence                    |   8.03 ms |  25.12 ms |
| Commit to IPC notice                         |    104 ms |    116 ms |
| Indexed event retrieval                      |   0.85 ms |   1.72 ms |
| Incremental selection, formatting, and offer |   4.10 ms |  18.09 ms |
| Cursor acknowledgement                       |   0.35 ms |   0.88 ms |
| Checkpoint selection and writes              |   7.59 ms |  40.07 ms |

Before adding the dedicated wake signal, the same benchmark hit the Windows fallback deadline at 1,397 ms p50 and 1,411 ms p95. Startup measured 2,346 ms p50 in that earlier run. Phase 3 reported a 2,880 ms startup median. The 500 ms startup target remains open. PowerShell startup and Node module loading dominate this workload. The hook now batches Git inspection, skips known tool retries before launching Git, and loads storage only for accepted hook payloads. The Node daemon's idle working set measured approximately 167 MiB in one separate process sample.

### Provider and native coverage

The Windows Codex host completed two turns in a single thread through a loopback model fixture. A decision saved between those turns appeared in the second request through UserPromptSubmit. The cursor recorded the adapter's exposure and the pending count reached zero. Claude Code was unavailable locally. Its generated hook commands and the real MCP stdio path were tested with documented payloads.

Cargo formatting passed. Build, tests, and Clippy stopped at the missing MSVC linker. Native watch interoperability and hosted CI remain unverified. The existing Windows, Linux, and macOS matrix requires native IPC tests before a cutover. See [native daemon installation and troubleshooting](phase-1.5-migration.md) and [development commands](development.md).
