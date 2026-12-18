# Phase 9 verification

Base `6e574dddcb37c7d68a9533bf2cf95e5c308e012c`. The PR check links and attached artifacts are the evidence for its exact head. The following is a coverage map, not a claim that a queued or skipped check passed.

## Reproduction and scope

A disposable baseline setup with an edited Claude Code SessionStart command returned human doctor 0 and JSON 1. Disconnect printed a preservation notice and then reported success with the row gone. A closed SQLite fixture with user_version 900 changed from DELETE to WAL before init rejected it. Status gave only unavailable. These failures are covered below. The old release script unconditionally submitted npm from the publish step and could only poll after submission. The failed publish/recovery paths here use simulated services only.

## Acceptance matrix

| ID  | Evidence and expected observation                                                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01 | phase6, phase3 and cleanup exercise declined setup after registration, repeated setup and consent.                                                                                                                                           |
| A02 | cleanup edits a managed hook and MCP server, invokes the disabled worker, checks no receipt and retries after manual review.                                                                                                                 |
| A03 | cleanup stops a child after pending commit, after one file and after both files on both operations. History survives.                                                                                                                        |
| A04 | cleanup injects concurrent changes and rename denial and checks unowned entries, symlinks and nonregular files. phase8 covers read-only and malformed files.                                                                                 |
| A05 | cli, phase6, recovery and packed-install check exit agreement, secret markers, local runtime and corrupt native package.                                                                                                                     |
| A06 | packed-lifecycle and packed-upgrade pin both releases by version, SRI and SHA-256. All logical table rows are compared across replacement, including sequence, redactions, worktrees, settings, pending offers and warning acknowledgements. |
| A07 | The same harness compares every installed candidate file, removes the package in temporary prefixes, reinstalls and verifies prior-client context reads. A moved installation must reconnect and preserve third-party settings.              |
| A08 | upgrade, git-context and recovery exercise v1/v2, a failing DDL transaction with a sentinel and concurrent init.                                                                                                                             |
| A09 | recovery and storage check missing, migration, exclusive lock, access, corruption and non-WAL future schema.                                                                                                                                 |
| A10 | recovery holds an uncommitted writer during online backup and checks that only the committed state survives. Broken copies are rejected separately.                                                                                          |
| A11 | git-context, phase3, handoff and packed-upgrade exercise Git scopes, independent project IDs, recreation, linked and detached worktrees.                                                                                                     |
| A12 | storage, phase3 and recovery cover duplicate events and receipts, rollback and simultaneous CLI writers.                                                                                                                                     |
| A13 | live, native-ipc, native-recovery and packed-install cover failed pipe, unacknowledged retry, bounded pages, unavailable wake file, runtime switches and restart.                                                                            |
| A14 | phase6 and packed-upgrade check removal through replacement, context, snapshot, exact handoff resume and live pull.                                                                                                                          |
| A15 | phase3, phase8 and packed-install use real independent client transports and installed hooks. All payloads are synthetic.                                                                                                                    |
| A16 | release-recovery simulates timeout, delayed acceptance and matching-package replay. Only one publish call is permitted.                                                                                                                      |
| A17 | release-recovery and release-archive exercise unknown or mismatched responses, exhausted visibility and bad paths.                                                                                                                           |
| A18 | release-recovery checks partial upload, matching or conflicting digests and the workflow concurrency group. Serialization is checked structurally, not through concurrent production dispatches.                                             |

## Evidence boundaries

Local Windows, Node 26.3.1 and pnpm 11.25.0. Frozen install and baseline build succeeded. Initial focused cleanup, CLI and Phase 6 checks passed (10), recovery passed (4) and simulated release recovery passed (6). The archive path shell check passed. The Windows Rust toolchain lacks the MSVC linker, so local native build, clippy and test results cannot establish parity. Use the eight-job CI run and its five platform-specific archives and SHA256SUMS files for exact-head results. CI creates separate private candidates per target. No universal publication artifact was requested. The manual attestation gate is intentionally skipped on PRs.

The local development-only Node package with the final packaged documentation was 128931 bytes, SHA-256 `7c0e0d8f42437e9306452c86a1ef4b7bf73dd9a825b71f9d0b757f5004af5445`. Its size is not comparable to universal packages containing five native binaries. The fixture prints individual cold SessionStart observations in milliseconds. These are observations, not thresholds. See the PR for final results.

| Source                       |   Bytes | Verified SHA-256                                                   |
| ---------------------------- | ------: | ------------------------------------------------------------------ |
| @getctxflow/cli@0.1.0        | 8604722 | `e13f32fc8e3335103c7699792027035df6dbf3e2fdc101b03fc986c952311f7a` |
| @getctxflow/cli@0.2.0-beta.2 | 8609005 | `afb85702794aeb4bc9572637e87c4e628b7ac8f34de8b6e7c76fda4b29a55a00` |

Use the [uninstall instructions](quickstart.md#upgrade-disconnect-or-uninstall) and [backup validation procedure](security.md#validate-a-sqlite-backup). Preserve the pre-upgrade database and provider files. No arbitrary downgrade, secure erasure or automatic restore is promised. No authenticated live host, model, release credentials or production deployment is tested by this work.
