# Native verification and release gates

The [CI workflow](../.github/workflows/ci.yml) pairs each proposed native binary with a runner of the same architecture. It checks Node's runtime architecture before testing or staging the binary. Node 24 runs the release build and npm installation on each target. Node 26 also runs regressions on Windows x64, Linux x64, and macOS ARM64.

| Candidate target | Runner             | Hosted result             |
| ---------------- | ------------------ | ------------------------- |
| Windows x64      | `windows-2025`     | Passed in run 48252708546 |
| Linux x64        | `ubuntu-24.04`     | Passed in run 48252708546 |
| Linux ARM64      | `ubuntu-24.04-arm` | Passed in run 48252708546 |
| macOS ARM64      | `macos-15`         | Passed in run 48252708546 |
| macOS x64        | `macos-15-intel`   | Passed in run 48252708546 |

Run 48252708546 passed all eight matrix jobs, including the five native builds and packed installations. [Hosted parity run](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/48252708546)

The workflow uses supported standard GitHub runner labels. Availability depends on repository and organization settings. [GitHub-hosted runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

## Required checks

- Cargo formatting, locked builds, tests and Clippy run on the stable toolchain.
- TypeScript build and type checking, Biome, and Vitest run with `CTXFLOW_REQUIRE_NATIVE=1`. A missing binary fails the native gate.
- Linux and macOS tests use the runner's existing `nobody` account to check that the kernel denies the socket connection from a different UID. Unix tests check owner-private data directory requirements and socket mode. The Windows gate creates a temporary standard account on the disposable runner, requires access denied against the live named pipe, and removes the account.
- Each release job installs its tarball into an isolated global npm prefix. The smoke test starts Node and Rust against the same populated database, checks runtime diagnostics, rejects a mismatched native checksum, and returns to Node. Provider regression tests in CI use documented payloads and local MCP stdio.

## Parity checklist

| Coordination behavior                               | Node coverage                               | Rust coverage in the native gate                                               |
| --------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------ |
| Start, stop, health and single-instance lock        | CLI and daemon tests                        | Native IPC integration and packed lifecycle                                    |
| Multiple projects and session registration          | Live sync and storage tests                 | Concurrent registrations and health calls                                      |
| Session leases and branch-aware subscriptions       | Live agent sessions and scoped replay       | Lease-backed watches, branch isolation and mismatched project/session denial   |
| Event notices, missed-event replay and reconnection | Durable event replay and cancellation tests | Committed references, resumed watches and replay after killing the daemon      |
| Database compatibility and runtime switching        | Migration and installed CLI tests           | Native health against TypeScript schema and the packed Node → Rust → Node test |
| Local transport security                            | Private Unix files and Windows HMAC         | Unix owner and permission checks, Linux distinct UID, Windows distinct SID     |

The native coverage column describes gates that require execution on the listed targets. During Phase 5.1, the Windows checkout lacked the MSVC linker and was available as a source snapshot.

The local Node-only candidate passed a clean Windows global npm install. Replacing the Phase 5 tarball with the Phase 5.1 tarball in the same prefix preserved an existing SQLite decision. Claude Code 2.1.337 and Codex 0.174.0-alpha.17 also passed a repeat of the bidirectional continuity check using local model-response fixtures. [Real-provider verification method](phase-5-verification.md)

The final local regression run passed 23 tests with two native process tests skipped and zero failures. Three tests timed out on the first run and passed in the isolated rerun and the final full run. Frozen dependency install, TypeScript build and type checking, and `cargo fmt` passed. Cargo build, tests, and Clippy stopped at the missing `link.exe`. The native Biome command could not launch. Biome WebAssembly checked 80 files with zero findings.

## Windows hook launcher

On Windows x64 with Node.js 26.3.1, five cold runs from a Git worktree with spaces in its path measured 881 ms median and 960 ms p95 through the installed Codex PowerShell command. The installed Claude Code direct executable and argument form took 505 ms median and 642 ms p95 against the same fixture. Starting an empty PowerShell process took 386 ms median and 462 ms p95. Run `node tests/bench-live.ts 5` from a built checkout to repeat this comparison.

Claude Code supports direct execution through its `args` field. Codex uses the provider's command form for the Windows hook. The benchmark adds no launcher or hook rewrite, so existing approvals continue to apply. [Claude Code hook configuration](https://code.claude.com/docs/en/hooks#command-hook-fields) · [Codex hooks](https://developers.openai.com/codex/hooks)

## Run the gates locally

On Windows, install Visual Studio Build Tools with Desktop development with C++ and a Windows SDK, then open an x64 Developer PowerShell. On Linux or macOS, install the platform's supported C toolchain. [Microsoft Build Tools](https://visualstudio.microsoft.com/downloads/)

```sh
cargo +stable fmt --all --check
cargo +stable build --locked --workspace
cargo +stable test --locked --workspace
cargo +stable clippy --locked --workspace --all-targets -- -D warnings
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
```

Set `CTXFLOW_REQUIRE_NATIVE=1` in the test environment, then run `pnpm exec vitest run --maxWorkers=1 --testTimeout=20000`. In PowerShell, use `$env:CTXFLOW_REQUIRE_NATIVE = '1'`. On a disposable Linux or macOS host with `/usr/bin/perl` and `sudo -n -u nobody` access, enable `CTXFLOW_TEST_DISTINCT_UID=1`. On a disposable Windows host with local account administration, enable `CTXFLOW_TEST_DISTINCT_SID=1` for the cross-account pipe check. Run these under the test fixture account, using only disposable data directories.

The official checkout is `Shavaiz-Ali/ctxflow` and its default branch is `master`. A push starts CI automatically. A maintainer can use **Run workflow** on `master` to test and attest the current candidates. Record the run ID, commit SHA, target, and individual job results when deciding whether to use an artifact. [CtxFlow Actions workflow](https://github.com/Shavaiz-Ali/ctxflow/actions/workflows/ci.yml)

## Attestation and download

Each successful packaging job uploads the tested tarball, native binary, build manifest, and `SHA256SUMS`. Use the tarball for installation so npm restores executable mode on Unix. Manually dispatch the workflow on the default branch to attest the tarballs and binaries after the full matrix passes. The dedicated job uses GitHub OIDC with attestation permission. [GitHub artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)

Verify the downloaded tarball against the expected repository and compare its SHA-256 against the candidate's manifest before installing:

```sh
gh attestation verify getctxflow-cli-0.1.0.tgz -R Shavaiz-Ali/ctxflow
shasum -a 256 getctxflow-cli-0.1.0.tgz
npm install --global --ignore-scripts ./getctxflow-cli-0.1.0.tgz
```

For diagnostics and manual verification see the [release guide](release.md) and [native migration guide](phase-1.5-migration.md).
