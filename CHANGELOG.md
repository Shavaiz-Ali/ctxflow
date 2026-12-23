# Changelog

## Unreleased

### 0.2.0-beta.3 candidate

- Add opt-in local ranking via `ctxflow context --ranked` and `ctxflow_retrieve_context`. Include scoped provenance, duplicate grouping, explicit decision replacements, possible conflicts and approximate output budgets.

- Keep edited integration entries recoverable and disabled during incomplete removal. Partial cleanup now exits 1.
- Align doctor verdicts, expose safe storage causes and guard newer SQLite schemas before WAL changes.
- Add a source-only snapshot validator, packed reinstall checks and protected release reconciliation.

## 0.2.0-beta.2

- Corrected the npm workflow to validate and publish an explicit local tarball path. The beta.1 tag records an unpublished candidate.

## 0.2.0-beta.1

- Added workspace integration previews for Cursor IDE, Cursor CLI, and Google Antigravity.
- Added project-scoped T3 Code MCP configuration and verified an explicit two-way handoff with standalone Codex.
- Verified that a real Codex model can use branch-scoped context from MCP.
- Clarified host verification and refresh status in setup and diagnostics, and protected read-only provider settings.

- Added guided setup and redacted diagnostics.
- Improved branch-aware startup ranking and source-referenced decision revision handling.
- Added a deterministic six-scenario context evaluation.
- Prepared a protected release workflow for verified native artifacts.

## 0.1.0 candidates

- Added Git-aware registration, automated capture, contextual handoffs, and durable synchronization.
- Verified native Rust distribution for Windows x64, Linux x64 and ARM64, and macOS x64 and ARM64.
- Made Rust the default in native packages and kept Node available for recovery.
