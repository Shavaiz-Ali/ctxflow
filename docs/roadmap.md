# Roadmap

The native cutover depends on passing the real IPC and packed runtime gates across the [candidate platform matrix](native-ci.md). Complete distinct-user access checks and establish release signing and provenance before switching the default.

| Phase | Milestone                                                                                                                                                            |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Project foundation with local storage, project commands, event replay, daemon IPC, MCP reads, and adapter detection.                                                 |
| 1.5   | Git worktrees, branch context, session attribution, checkpoints, and a native daemon with a versioned IPC contract. Native cutover is pending platform verification. |
| 2     | Explicit capture, evidence snapshots, provider-independent handoffs, and resume via CLI and MCP.                                                                     |
| 3     | Opt-in Claude Code and Codex hooks, automatic same-branch startup continuity, and deterministic context selection.                                                   |
| 4     | Local IPC watches, lease and cursor persistence, prompt-boundary refresh, and evidence-based conflict warnings.                                                      |
| 5     | Harden hook startup and input handling, verify provider-host behavior, test an independent npm install, and gate native cutover on verified parity.                  |
| 6     | Establish signed, reproducible release artifacts on the validated platform matrix and complete native cutover after real IPC tests pass.                             |
| 7     | Deeper conflict detection and context relevance improvements.                                                                                                        |
| 8     | Optional team collaboration and cloud synchronization.                                                                                                               |
