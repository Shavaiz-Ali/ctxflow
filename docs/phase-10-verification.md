# Phase 10 verification

[Baseline ce59acc](https://github.com/Shavaiz-Ali/ctxflow/commit/ce59acc8350a20d387cb6ca0083248df06c22b93) · [Implementation f2a3431](https://github.com/Shavaiz-Ali/ctxflow/commit/f2a34314f31f509ed3bc074aed1d8945f0e0d9d6) · [Push CI](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/50468736125) · [PR CI](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/50468766262) · [Latest PR checks](https://github.com/Shavaiz-Ali/ctxflow/pull/15/checks)

## Measured retrieval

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

## Execution record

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
| 1   | Older relevant decision | Rotate cookies outranks a flood of unrelated recent edits. Six-topic workload also measures hit rate.                                                                                                                |
| 2   | Empty query             | Empty string equals omitted query. Pending work and a constraint surface.                                                                                                                                            |
| 3   | Hints                   | Case-insensitive term match and a Windows-style file hint select different records. The path includes a source line.                                                                                                 |
| 4   | Project                 | [protocol.test.ts](../tests/protocol.test.ts) uses two registrations in one database. Only the selected project's task appears over stdio.                                                                           |
| 5   | Scope                   | The main session needs the correct checkout and provider. A matching path cannot reveal excluded IDs.                                                                                                                |
| 6   | Linked trees            | A project constraint crosses worktrees. A branch decision and session remain isolated. A cross-branch pointer reveals no target ID.                                                                                  |
| 7   | Git history             | Detach hides attached records. An observed deletion followed by recreation yields a new branch ID.                                                                                                                   |
| 8   | Duplicates              | Two sources share one statement, retaining both IDs or reporting omitted origins under pressure.                                                                                                                     |
| 9   | Distinct decisions      | Negated advice stays distinct with the same reference.                                                                                                                                                               |
| 10  | Supersession            | Only an explicit visible target is retired. Original storage remains intact.                                                                                                                                         |
| 11  | Conflicts               | Both divergent decisions carry a possible conflict. Forgetting the target leaves an unresolved link.                                                                                                                 |
| 12  | Budget                  | Five budgets from 128 to 8192 count escaped UTF-8 JSON and newline. An oversized statement keeps attribution and no misleading prefix.                                                                               |
| 13  | CLI and MCP             | [Protocol](../tests/protocol.test.ts) and [packed install](../tests/packed-install.ts) compare actual CLI JSON and stdio structured content.                                                                         |
| 14  | Live                    | [Live tests](../tests/live.test.ts) cover failed host output, cursor retry, scoped refresh and replay horizon. [Packed upgrades](../tests/packed-upgrade.ts) preserve a pending offer across retrieval.              |
| 15  | Forget                  | Forgotten text and pointer IDs disappear from ranked evidence and explanations. Packed fixtures also test forgotten evidence.                                                                                        |
| 16  | Database                | [Phase 9 probe](../tests/verify-phase9-retrieval.ts) compares every table, legacy CLI output, IDs, integrity and foreign keys before and after reads.                                                                |
| 17  | Prior artifacts         | A snapshot remains readable, explicit handoff resume stays equal and event position is stable.                                                                                                                       |
| 18  | Offline                 | A fresh CLI process ranks the fixture without starting a daemon.                                                                                                                                                     |
| 19  | Privacy                 | Legacy synthetic credentials in text and references are excluded. Invalid hints and query credentials never echo in captured CLI output or MCP errors. Existing diagnostics and redaction tests remain in the suite. |
| 20  | Repeatability           | Equal timestamps return identical pages ordered by ID. A single read snapshot and fixed weights avoid clock-dependent scoring.                                                                                       |

## Limits

The 32-row window per category and eligible scope can miss older matches, supersession targets and contradictions. SQLite may inspect more rows than the engine materializes. A ref deleted and recreated without an intervening observation cannot reliably be distinguished from a moved branch. Conflict markers are conservative shared-reference warnings. The query is lexical. A token estimate counts a single compact representation at four bytes per token. Transport framing, host logs, actual model tokenization and model consumption are outside this test. Secret screening is heuristic. No live provider, publishing, production deployment or new platform support is claimed.
