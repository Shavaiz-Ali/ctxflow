# Phase 5 verification

## Architecture and data safety

SQLite schema v5 remains the durable store. The existing TypeScript services own database migrations, evidence, session leases, and delivery cursors. Node and Rust provide local coordination over the existing IPC protocol. The hook entry validates the provider, lifecycle event, and bounded input before loading its worker. The worker keeps SQLite and Git on the same scoped capture and restoration path used by the existing services.

The verification suite includes populated v1 and v2 database migrations, concurrent project registration, worktree and branch isolation, restart replay, and interrupted delivery. The receiver recovery test reopens the SQLite store after an unacknowledged offer and verifies that a replacement offer works while acknowledgements from another project or the abandoned offer fail.

New authored context and source labels are screened for known credential formats before the write transaction. Hook diagnostics contain fixed messages and optional numeric timing and memory data. Provider connection commands continue to request confirmation, and provider trust is managed through each host. [Security model](security.md)

## Real providers on Windows

The test ran Claude Code 2.1.337 and Codex CLI 0.174.0-alpha.17 in a disposable Git project after normal project and hook review. Each host sent model API requests to a local fixture. The fixture supplied synthetic responses and requested MCP calls. The test observed what each host included in its requests and verified durable writes in SQLite.

- Claude Code registered a session, restored startup evidence, and wrote a branch-scoped decision using the real MCP server. A second Claude Code session also registered and restored that decision at startup.
- Codex received that decision at startup and retrieved the persisted source evidence through MCP. A subsequent prompt in the same thread carried incremental context. A second branch's marker stayed out of the requests. The acknowledgement cursor advanced, and the following turn left the exposure timestamp unchanged.
- Codex used the MCP capture tool to save a branch-scoped task. The same running Claude Code session received the task in the next prompt's incremental context and acknowledged exposure.
- Commercial model behavior and independent account credentials were outside this local test.

## Hook performance on Windows

Windows x64, Git 2.54.0, Node.js 26.3.1, and five observations per run in a small Git fixture. Each pair is median / p95. The cold measurements use new PowerShell and Node processes. The warm service keeps the imports and SQLite connection open and still inspects Git for each lifecycle event.

| Metric                     |             Before |              After | Phase 5 median goal |
| -------------------------- | -----------------: | -----------------: | ------------------: |
| Cold startup restoration   |   2,356 / 2,547 ms |   1,599 / 2,347 ms |             <500 ms |
| Warm startup restoration   |       393 / 412 ms |       382 / 428 ms |                   — |
| Hook worker imports        |   1,741 / 2,035 ms |         68 / 89 ms |                   — |
| Hook peak resident memory  |      195 / 196 MiB |        77 / 77 MiB |                   — |
| Indexed event retrieval    |     0.89 / 3.20 ms |     0.91 / 5.78 ms |                   — |
| Incremental delivery       |     5.57 / 9.28 ms |     5.17 / 7.99 ms |              <10 ms |
| Commit to IPC notification | 106.09 / 111.56 ms | 109.35 / 114.75 ms |             <150 ms |
| Checkpoint generation      |    6.73 / 61.40 ms |    4.50 / 35.28 ms |              <20 ms |

The warm, import, and memory baselines came from a separate profiling run before bundling. The other baseline values came from the original benchmark. On the final run, the standalone PowerShell launch had a 621 ms median and Git inspection in the cold path had a 355 ms median. A bundled run under concurrent install and provider activity measured 2,541 / 6,675 ms for cold startup. These are local samples. The Windows cold-start target remains open.

After building, run `node tests/bench-live.ts 5`. Set `CTXFLOW_HOOK_PROFILE=1` for sanitized timing and memory measurements on individual hooks.

## Release verification

The public registry already contains an unrelated unscoped `ctxflow` package. The local candidate is the private `@ctxflow/cli` tarball and exposes the `ctxflow` command. A clean Windows npm global install in a temporary prefix outside the checkout verified the command shim, SQLite initialization, doctor, generation of both provider configurations, MCP stdio, installed hook capture and restoration, and evidence retention after disconnect. The candidate uses the Node daemon by default. [Build and install instructions](release.md)

The Windows frozen dependency install, TypeScript build, and type checking passed. Vitest reported 23 passed, zero failed, and two skipped. The native Biome executable could not launch. Biome 2.6.10 WebAssembly checked 80 source and configuration files with zero findings.

The Windows stable Rust formatter passed. Build, tests, and Clippy stopped at the missing x64 MSVC linker. Native process tests were skipped locally. CI requires real native IPC and installs a platform-specific release artifact on the Windows, macOS, and Linux runners. Hosted results remain unverified.

The next milestone is to exercise verified native artifacts on the target runner platforms, check Windows named-pipe and Unix peer access with distinct users, and establish signing and provenance before revisiting the default runtime.
