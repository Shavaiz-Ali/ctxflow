# Phase 4 implementation plan

Phase 3 commits authored and hook-generated evidence to SQLite with event references, then reads bounded branch context at SessionStart. The native protocol validates registered sessions and committed event IDs, and subscription requests currently return an unsupported response. The Node daemon has separate local health and shutdown framing. Neither daemon is required for capture or retrieval.

1. Extend the versioned local protocol with a bounded, authenticated wait for changes. Scope each lease and wake to an existing project and session. Use committed SQLite rows as the source of truth, filesystem wakeups for the Node daemon, and a bounded fallback for missed signals. Keep the legacy commands and the Node compatibility runtime.
2. Add an additive SQLite migration for live session observations, branch cursors, leased subscribers, and warning acknowledgements. Derive a bounded live replay window from the existing event log. Preserve durable context history and recover expired cursors through a bounded branch refresh.
3. Use the documented UserPromptSubmit hook output for Claude Code and Codex. Reuse target worktree validation and the current privacy and ranking rules. Advance the cursor after successful adapter output and label what the adapter actually observed. Provide explicit MCP and CLI retrieval and acknowledgement.
4. Compute warnings from structured overlapping edits, explicit task status changes, and observed branch or commit changes. Retain evidence and allow explicit acknowledgement.
5. Profile the Phase 3 startup path before changing performance-sensitive code. Verify Node and native IPC where executable toolchains are available, and report actual provider-host and CI coverage.
