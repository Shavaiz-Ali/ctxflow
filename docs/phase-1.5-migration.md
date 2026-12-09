# Phase 1.5 migration plan

1. Inspect Git through read-only plumbing and use its canonical common directory to look up the local repository. Preserve the original UUID when an existing registration matches a worktree. Stop on ambiguous registrations and retain every original record.
2. Add branch and worktree tables and nullable historical attribution in the existing TypeScript migration runner. Preserve Phase 1 rows and sequences. Record later events against the checkout observed at the time of capture.
3. Extend the context engine and expose daemon-independent inspection through CLI and MCP. Persist deterministic checkpoints with evidence references.
4. Add a Tokio daemon and a shared, versioned request contract. Rust reads health and event position from SQLite while TypeScript owns the schema and durable writes. Verify interoperability and lifecycle before retiring the Node runtime.

Packaged native candidates use platform-specific paths and verify their target, version, size, and digest before execution. The source override and explicit `--native` option remain available. See [release packaging](release.md) for the signing plan and tested scope.

## Verification status

The native daemon passed the build, transport, distinct-user access, and packaged lifecycle gates on all five target platforms. A native tarball now selects Rust by default. Source checkouts and Node-only archives use Node by default. [Hosted parity run](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/48252708546)

Run `ctxflow init` to migrate to schema v5 before starting the daemon. On a supported development host, use `cargo build --locked --workspace`, set `CTXFLOW_REQUIRE_NATIVE=1`, then run `pnpm test --maxWorkers=1`. Install official MSVC Build Tools and the Windows SDK on Windows. Use `CTXFLOW_DAEMON_BIN` with `--native` to select an absolute path to a locally built binary.

To try a verified package, stop the current daemon with `ctxflow daemon stop`, run `ctxflow daemon start`, and check `ctxflow doctor` in another terminal. To return to Node, run `ctxflow daemon stop` followed by `ctxflow daemon start --node`. The runtimes share a single-instance lock and the same SQLite data directory. A package with an invalid native binary fails startup validation. `--node` bypasses native discovery for rollback. [Native CI and parity matrix](native-ci.md)
