# Phase 10 verification

[Baseline ce59acc](https://github.com/Shavaiz-Ali/ctxflow/commit/ce59acc8350a20d387cb6ca0083248df06c22b93) · [Implementation f2a3431](https://github.com/Shavaiz-Ali/ctxflow/commit/f2a34314f31f509ed3bc074aed1d8945f0e0d9d6) · [Push CI](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/50468736125) · [PR CI](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/50468766262) · [Latest PR checks](https://github.com/Shavaiz-Ali/ctxflow/pull/15/checks)

## Final review regressions

On [e47aed8](https://github.com/Shavaiz-Ali/ctxflow/commit/e47aed870f434f2a8c24a235e1ff3571e26e56ef), two new [retrieval tests](../tests/retrieval.test.ts) failed before the engine changes. A later duplicate made a valid replacement unresolved, and a legacy group missed a conflict flag. After the fixes, all 17 tests in the retrieval and protocol files passed locally on Windows with Node 26.3.1.

- With fixed timestamps, B supersedes A even after C repeats A. B names A, the original three rows retain their IDs and provenance in storage, and repeated reads agree. Forgetting A leaves B unresolved without exposing A's ID or silently retargeting C. A forward link to a newer duplicate, a malformed target, a self-link, a two-node cycle and a project-to-branch scope mismatch cannot retire evidence.
- Three active decision groups share one reference. Reported X has two origins, reported Y contradicts X, and legacy X lacks capture metadata. All three receive the warning. Forgetting Y clears both remaining warnings. Different scopes sharing a reference do not conflict.
- A [stdio test](../tests/protocol.test.ts) verifies the MCP list caps of 900 statement characters and 300 reference characters. The same record is abbreviated at 256 ranked tokens, complete at 1,024, and available in full by ID on the second ordinary CLI JSON page. The protocol suite also compares CLI and MCP ranked output directly.

Three further regressions failed on [103a805](https://github.com/Shavaiz-Ali/ctxflow/commit/103a805d0b83e2549e7e83379f2363a97011a163). They exercise a same-time replacement across positions 128 and 129, an invalid forward edge in a chain of otherwise valid replacements, and migrated project decisions with null scope. After these corrections all 20 retrieval and protocol tests passed locally. The 512-row ceiling, session boundary and rejection of genuine cycles still apply.

Run `pnpm exec vitest run --dir tests tests/retrieval.test.ts tests/protocol.test.ts --maxWorkers=1` after building. See [PR #15 checks](https://github.com/Shavaiz-Ali/ctxflow/pull/15/checks) for the full matrix and native packaging results on the current head. The historical measurements below describe their original runs.

## Review fix for older decisions

The [reviewed implementation](https://github.com/Shavaiz-Ali/ctxflow/commit/84fc7cb9c516094bfb31e7f405161d6ef844a6d7) selected only 32 decisions per eligible scope. The earlier mixed benchmark had six decisions, so it never exercised that cutoff. On the reviewed reader, the new 160-decision test returned ID ending in 159 instead of the oldest ID ending in 000. The corrected reader returns the oldest decision for either the Unicode query or the file hint. The original recent 32 remain identical with empty hints.

### Same-category benchmark

Run `node --expose-gc tests/evaluate-retrieval.ts --dense` after building the workspace. For the before measurement use this PR's benchmark file with the reviewed engine and storage built at `84fc7cb`. The assertion intentionally fails on that reader after printing the metrics. The `--baseline` switch below is for the earlier Phase 9 comparison only.

The dense fixture has 2,048 branch decisions plus one setup constraint. Six targets sit 155–160 places back. All decisions mention retries. Of 60 warm requests, 20 use terms only, 20 use a path only and 20 use both. Each request has one known target. The same Windows machine, Node 26.3.1, six warm-ups, 12-entry limit, 2,048-token budget and sampling method below apply to both rows.

| Reader         | Hits at 5 | Median ms | p95 ms | Mean JSON bytes | Sampled heap increase (bytes) | Peak sampled RSS (bytes) | RSS increase (bytes) |
| -------------- | --------: | --------: | -----: | --------------: | ----------------------------: | -----------------------: | -------------------: |
| Reviewed head  |      0/60 |      2.80 |   3.69 |            3702 |                      33478464 |                204775424 |              1183744 |
| Bounded search |     60/60 |     22.48 |  35.02 |            3863 |                      33788136 |                194789376 |              4632576 |

The deeper search costs time. Average output grew by 161 bytes (4.3%) and sampled heap growth increased by about 0.31 MB. Absolute RSS and growth depend on process initialization. These are single-run observations, with no speed or memory threshold. The mixed workload still achieved 60/60 hits at five with 3,703 mean bytes. Linux x64 Node 24 CI runs both quality fixtures. The [PR description](https://github.com/Shavaiz-Ali/ctxflow/pull/15) records the final review SHA and exact CI links. The [current checks](https://github.com/Shavaiz-Ali/ctxflow/pull/15/checks) include the five native installation and upgrade targets.

### Selection and isolation checks

- Rows are read in descending creation time and ID order, with strict tuple comparison across pages. The 160-decision test uses tied timestamps, repeats the same request and checks the UTF-8 bound. A nonmatching query adds no older entries.
- The 514-decision test counts actual repository rows in a transaction. Empty hints read 32. With a selective hint, position 512 qualifies and 513 stays outside. A common term fills the 16 older slots early, with 48 groups in total.
- The historical scope test puts matching branch and session decisions behind 65 rows each. It excludes another project, another session, synthetic credentials, forgotten evidence and a superseded decision whose replacement uses different words. Switching branches removes the matches. Existing linked-worktree, detached HEAD and protocol tests also apply.
- The Phase 9 CLI compatibility probe passed again across 21 tables. No schema, migration, public arguments, response fields, live cursors or acknowledgment behavior changed. See [selection policy](architecture.md#ranked-reads) for the bounds.

## Original Phase 10 measurement

Windows x64, Node 26.3.1, separate processes, the same 2,049 synthetic records per run, six warm-ups and 60 measured queries. [The fixture](../tests/evaluate-retrieval.ts) rotates through six topics. Each has one known older decision with a matching source path. Recent edits, progress and tasks dominate the chronological window. The metric counts requests where that specific decision appears among the first five. Each reader returns at most 12 entries. This tests a deliberately difficult chronology and does not estimate general user accuracy.

| Warm read             | Hits at 5 | Median ms | p95 ms | Mean JSON bytes | Sampled heap increase | Peak sampled RSS | RSS increase |
| --------------------- | --------: | --------: | -----: | --------------: | --------------------: | ---------------: | -----------: |
| Phase 9 chronological |      0/60 |      1.43 |   3.69 |            6419 |              15675784 |        193724416 |       139264 |
| Phase 10 ranked       |     60/60 |     37.82 |  58.17 |            3703 |              33659928 |        205635584 |      3497984 |

After local tests finished, a second back-to-back measurement on the same machine using the unchanged chronological path and ranked path reproduced both hit rates and byte counts. Median and p95 were 1.49 and 2.05 ms for chronological reads and 26.97 and 55.53 ms for ranked reads. Sampled heap increases were 15,679,208 and 33,677,424 bytes respectively. Peak RSS was 196,612,096 and 208,388,096 bytes.

The ranked output was 42.3% smaller on this fixture. Its derived records have different fields than raw entries. Relevance and compactness cost time and memory. The ranked path reads multiple scoped category pages, parses rows, groups sources, scores and accounts for JSON. No latency win is claimed. Times include selection and serialization with a resolved project and open SQLite store. They exclude process launch and Git discovery. Memory values are bytes sampled after each request relative to a post-GC baseline where applicable. They include runtime overhead, miss transient peaks and vary with allocator state and machine load.

Run after building the workspace. The baseline switch selects the unchanged chronological reader. For the recorded baseline the benchmark ran with the original Phase 9 build before retrieval edits.

```sh
node --expose-gc tests/evaluate-retrieval.ts --baseline
node --expose-gc tests/evaluate-retrieval.ts
node tests/verify-phase9-retrieval.ts /absolute/path/to/phase9/apps/cli/dist/bin.js
```

## Original implementation execution record

- Built the pinned Phase 9 source separately with frozen dependencies. The old CLI initialized and populated an isolated database and created a handoff. The new CLI found the same decision ID. Historical output stayed identical across both readers. All 21 tables matched, integrity was OK and foreign key checks were clean.
- Local production builds (30 web pages), typecheck, lint, six automatic context-quality scenarios and the release archive safety check passed. All six scenarios had full decision, pending-task and constraint recall, correct stale detection and provenance, zero duplicate rate and zero cross-project or cross-branch markers. Context sizes ranged from 2,127 to 2,186 bytes.
- The complete local Vitest run passed 56 tests and skipped three (two native checks and the non-Windows permission case). Local Rust formatting passed. The Windows toolchain lacked the MSVC linker for Clippy, Rust builds and tests. The Linux Biome 2.6.10 binary in WSL checked the repository because the Windows binary failed to launch.
- On the implementation PR run all eight jobs passed formatting, Clippy, locked Rust build and tests, frozen install, production builds, TypeScript, lint and the full Vitest step with native IPC required. The [Linux x64 Node 24 push log](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/50468736125/job/155724658460) shows 18 files, 58 passing tests and one Windows-only skip. The recovery suite selects the matching platform permission probe. That Linux runner measured 60/60 hits at five, median 6.06 ms and p95 7.37 ms. Do not compare those timings directly with the Windows baseline.
- The implementation push and PR runs both finished successfully with eight of eight matrix jobs green and all five packaging steps passed. Five Node 24 jobs build separate candidates for Windows x64, Linux x64 and arm64, and macOS x64 and arm64. Each checks packed installation, a CLI and MCP round trip, native and fallback behavior and upgrades from checksum-pinned 0.1.0 and 0.2.0-beta.2 in temporary prefixes. Node 26 runs on Windows x64, Linux x64 and macOS arm64. See the [PR](https://github.com/Shavaiz-Ali/ctxflow/pull/15) for the final verification-only commit and both of its run links.
- Static review found no changes to SQL migrations, schema 5, record format 3, IPC v1, diagnostic format 1, live delivery implementation, consent, backup code, native sources or release workflow. CI adds a quality check on Linux x64 Node 24. Candidate attestations remain restricted to eligible dispatches.

## Acceptance coverage

All scenarios use disposable data. The ranking tests are in [retrieval.test.ts](../tests/retrieval.test.ts) unless another file is named.

| #   | Check                   | Automated evidence                                                                                                                                                                                                   |
| --- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Older relevant decision | Rotate cookies outranks a flood of unrelated recent edits. The 160-decision regression and dense benchmark exercise same-category recall.                                                                            |
| 2   | Empty query             | Omitted, empty and whitespace hints keep the original recent page. Pending work and a constraint surface.                                                                                                            |
| 3   | Hints                   | Case-insensitive term match and a Windows-style file hint select different records. The dense workload covers query-only, path-only and combined hints.                                                              |
| 4   | Project                 | [protocol.test.ts](../tests/protocol.test.ts) uses two registrations in one database. Only the selected project's task appears over stdio.                                                                           |
| 5   | Scope                   | The main session needs the correct checkout and provider. A matching path cannot reveal excluded IDs.                                                                                                                |
| 6   | Linked trees            | A project constraint crosses worktrees. A branch decision and session remain isolated. A cross-branch pointer reveals no target ID.                                                                                  |
| 7   | Git history             | Detach hides attached records. An observed deletion followed by recreation yields a new branch ID.                                                                                                                   |
| 8   | Duplicates              | Two sources share one statement, retaining both IDs or reporting omitted origins under pressure.                                                                                                                     |
| 9   | Distinct decisions      | Negated advice stays distinct with the same reference.                                                                                                                                                               |
| 10  | Supersession            | Chronology uses the exact authorized target. Later duplicates preserve valid links. Malformed, forward, cyclic and cross-scope links remain unresolved.                                                              |
| 11  | Conflicts               | All active decision groups sharing a scoped reference with divergent content are flagged. Identical text alone, forgotten contradictions and other scopes do not trigger warnings.                                   |
| 12  | Budget                  | Five budgets from 128 to 8192 count escaped UTF-8 JSON and newline. An oversized statement keeps attribution and no misleading prefix.                                                                               |
| 13  | CLI and MCP             | [Protocol](../tests/protocol.test.ts) and [packed install](../tests/packed-install.ts) compare CLI JSON and stdio output. Long statements exercise list caps, ranked budgets and paginated CLI history.              |
| 14  | Live                    | [Live tests](../tests/live.test.ts) cover failed host output, cursor retry, scoped refresh and replay horizon. [Packed upgrades](../tests/packed-upgrade.ts) preserve a pending offer across retrieval.              |
| 15  | Forget                  | Forgotten text and pointer IDs disappear from ranked evidence and explanations. Packed fixtures also test forgotten evidence.                                                                                        |
| 16  | Database                | [Phase 9 probe](../tests/verify-phase9-retrieval.ts) compares every table, legacy CLI output, IDs, integrity and foreign keys before and after reads.                                                                |
| 17  | Prior artifacts         | A snapshot remains readable, explicit handoff resume stays equal and event position is stable.                                                                                                                       |
| 18  | Offline                 | A fresh CLI process ranks the fixture without starting a daemon.                                                                                                                                                     |
| 19  | Privacy                 | Legacy synthetic credentials in text and references are excluded. Invalid hints and query credentials never echo in captured CLI output or MCP errors. Existing diagnostics and redaction tests remain in the suite. |
| 20  | Repeatability           | Tied timestamps cross a keyset page boundary, with repeatable ID ordering. A single read snapshot and fixed weights avoid clock-dependent scoring.                                                                   |

## Limits

Without terms or file hints, retrieval keeps the original 32-row window. With hints, each eligible category and scope has a 512-row search ceiling and up to 16 additional matching groups. Early stopping, these limits and the output budget can omit matches, duplicates, replacement links and contradictions. Use explicit history for deeper inspection. SQLite may inspect more rows than the engine materializes. A ref deleted and recreated without an intervening observation cannot reliably be distinguished from a moved branch. Conflict markers are conservative shared-reference warnings. The query is lexical. A token estimate counts a single compact representation at four bytes per token. Transport framing, host logs, actual model tokenization and model consumption are outside this test. Secret screening is heuristic. No live provider, publishing, production deployment or new platform support is claimed.
