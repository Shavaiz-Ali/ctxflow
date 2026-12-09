# Phase 1.5 migration plan

1. Inspect Git through read-only plumbing and use its canonical common directory to look up the local repository. Preserve the original UUID when an existing registration matches a worktree. Stop on ambiguous registrations and retain every original record.
2. Add branch and worktree tables and nullable historical attribution in the existing TypeScript migration runner. Preserve Phase 1 rows and sequences. Record later events against the checkout observed at the time of capture.
3. Extend the context engine and expose daemon-independent inspection through CLI and MCP. Persist deterministic checkpoints with evidence references.
4. Add a Tokio daemon and a shared, versioned request contract. Rust reads health and event position from SQLite while TypeScript owns the schema and durable writes. Verify interoperability and lifecycle before retiring the Node runtime.

Packaged native candidates use platform-specific paths and verify their target, version, size, and digest before execution. The source override and explicit `--native` option remain available. See [release packaging](release.md) for the signing plan and tested scope.

## Verification status

The native cutover is gated on a successful Rust build and transport test. The Windows development environment lacked the MSVC linker and blocked the alternative Rust toolchain through Application Control. The Node compatibility daemon remains the default. Use `ctxflow daemon start --native` to test a native binary on a supported build host. The native test gate exercises real local socket or named-pipe IPC, malformed and oversized frames, abrupt disconnects, failed startup, stale endpoint recovery, and session registration across projects. The CI matrix requires native tests on Windows, Linux, and macOS. Its configuration does not establish a passing run.

Phase 4 adds lease-scoped v1 watches and startup, replay, cancellation, and project-isolation assertions to the native test gate. Run `ctxflow init` to migrate to schema v5 before starting the daemon. On a supported development host, use `cargo build --locked --workspace`, set `CTXFLOW_REQUIRE_NATIVE=1`, then run `pnpm test --maxWorkers=1`. Install official MSVC Build Tools and the Windows SDK on Windows. Use `CTXFLOW_DAEMON_BIN` to select an absolute path to a locally built binary. Node remains the default until native parity has been verified.

To try a verified package, stop the current Node daemon with `ctxflow daemon stop`, start Rust with `ctxflow daemon start --native`, and check `ctxflow doctor` in another terminal. To return to Node, run `ctxflow daemon stop --native` followed by `ctxflow daemon start`. The runtimes share a single-instance lock and the same SQLite data directory. An explicit Rust start fails with a diagnostic if the binary is missing or invalid. [Native CI and parity matrix](native-ci.md)
