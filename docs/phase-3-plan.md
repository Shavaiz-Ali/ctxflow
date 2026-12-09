# Phase 3 implementation plan

The existing CLI, provider adapters, Phase 2 capture and handoff services, Git resolution, and SQLite transactions remain the foundation. CLI hooks will call TypeScript directly so capture and restoration work with both daemons stopped.

1. Translate documented Claude Code and Codex lifecycle events into a bounded normalized contract. Install project-local command hooks and MCP entries only after preview and confirmation. Retain a reversible record of the managed entries.
2. Add project-level opt-in and output budgets. Bind hook execution to the registered project, worktree, provider, and installation. Accept structured tool metadata on an allowlist and never open transcript or project source files for capture.
3. Persist delivery receipts and evidence transactionally. Reuse session rows and checkpoints. Deduplicate provider delivery IDs, bound checkpoint generation, and mark abandoned sessions without losing evidence.
4. Rank safe shared and current-branch evidence and return it in the documented SessionStart output. Record explicit task updates and preserve prior evidence and provenance.
5. Verify with real CLI and MCP processes, documented provider hook fixtures, concurrent worktrees, and supported provider-host smoke tests where possible. Keep the Rust parity gate and the Node compatibility daemon.
