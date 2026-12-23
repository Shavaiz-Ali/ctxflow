# Phase 10 retrieval plan

Inspected master at `ce59acc8350a20d387cb6ca0083248df06c22b93`. The new view is opt-in. Published installations keep their existing behavior.

| Existing path                  | Constraint and change                                                                                                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BranchContext and selectBranch | Capture observes Git and owns attribution. Resolve the current project, active ref and registered worktree on each explicit read. No caller-supplied project or branch override.                                              |
| ContextEngine and storage      | Existing list filters are chronological with stable ID ties. Keep history and exact ingest identities. Reuse the SQL redaction predicate and category/time indexes. Restrict eligibility before LIMIT and scoring.            |
| ContextWorkflow                | Read transaction checks project identity including the configured MCP checkout. Reuse it without writing snapshots, checkpoints, events or handoffs. Existing snapshot membership and resume ordering remain intact.          |
| Startup, live and sync         | Startup has category pages and reference-based revisions. Live scans a contiguous event window and acknowledges successful local exposure. Neither is an arbitrary query. Do not reorder events or acknowledge a ranked read. |
| CLI and MCP                    | Preserve default context output, historical selection and existing strict tool schemas. Add a ranked mode and one read-only tool sharing selection and serialization.                                                         |
| Privacy                        | No file reads from hints, query persistence, external calls, model downloads or telemetry. Filter secrets before grouping and produce only fixed explanations.                                                                |

Keep the newest 32 per category and scope. When a task or path is supplied, [search bounded older pages](architecture.md#ranked-reads) for up to 16 extra matching groups per full window. Award exact path and term matches, current worktree affinity, pending state, category and bounded recency. Use a total ordering. Collapse exact repeats within a scope and keep evidence IDs. Use an explicit same-scope decision pointer in the existing reference field for replacement. Keep divergent recommendations visible. Account for metadata and JSON encoding inside the byte budget, withholding an oversized statement rather than cutting off a qualification.

Keep schema 5, record format 3, diagnostic format 1 and IPC v1. Tests cover scope and redaction before ranking, conflicts, replacement, tight budgets, real CLI/MCP parity, packed upgrades and comparison with the unchanged Phase 9 reader. [Verification](phase-10-verification.md).
