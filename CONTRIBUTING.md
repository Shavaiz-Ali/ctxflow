# Contributing to CtxFlow

Use Node.js 26 LTS or Node.js 24.14+, pnpm 11.25.0, and Git. Native daemon work additionally requires Rust stable and your platform's C toolchain. Clone the repository, install with `pnpm install --frozen-lockfile`, and build with `pnpm build`.

Apps are in `apps/`. Domain contracts, storage, context, events, MCP, and adapters are in `packages/`. The daemon and IPC crates are in `crates/`. Protocol schemas and shared fixtures are in `protocol/v1/`. Integration tests exercise real Git repositories, Phase 1 and Phase 1.5 database upgrades, and a handoff between independent MCP clients. Native transport tests run when a binary is built and are mandatory in CI.

Run the [packed-install smoke test](docs/release.md) when changing package entry points, hook commands, dependencies, or native binary discovery. Use a disposable prefix and leave publication to a separately authorized release workflow.

Before submitting a pull request:

1. Explain the user-visible behavior and link the relevant issue if one exists.
2. Run `pnpm format`, `pnpm lint`, `pnpm typecheck`, and `pnpm test`.
3. Run `cargo fmt --all --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, `cargo build --locked --workspace`, and `cargo test --locked --workspace`. Build the Rust binary before TypeScript integration tests.
4. Add focused tests for new behavior or regressions. Use temporary data directories for persistence and process tests.
5. Describe changes to SQLite, project configuration, agent permissions, or IPC behavior in the pull request and update the relevant docs.

Use strict TypeScript, explicit ESM imports, and workspace dependencies for imports across packages. Keep SQLite migrations append-only and update the Drizzle table definitions alongside each migration. See the [development guide](docs/development.md) for local workflows.
