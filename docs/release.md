# Release candidate installation

CtxFlow's executable remains `ctxflow`. The public npm registry lists an existing unscoped `ctxflow` package. The project stages a private `@ctxflow/cli` candidate. The scoped name returned 404 from the public registry during verification. Registry ownership and publication are separate release decisions. [npm registry entry](https://www.npmjs.com/package/ctxflow)

## Build and install the candidate

Use Node.js 24.14 or later in the Node 24 line, or Node.js 26, and pnpm 11.25.0. The source build also needs Git.

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/stage-release.ts ./release-stage
cd release-stage
npm pack --ignore-scripts
cd ..
npm install --global --ignore-scripts ./release-stage/ctxflow-cli-0.1.0.tgz
ctxflow --version
```

Run `ctxflow init`, `ctxflow connect --all`, `ctxflow capture enable`, and `ctxflow doctor` in the new project. Review the generated hooks in each host. If you move from a source checkout to an installed package, use `ctxflow disconnect --all` followed by `ctxflow connect --all` to update the managed absolute paths. Disconnecting preserves the database.

The tarball includes the CLI, MCP server, hook worker, and the local runtime packages. It declares exact tested direct dependency versions and installs without workspace links. `ctxflow daemon start` selects verified Rust in a native tarball. Node-only tarballs and source checkouts default to Node. The installation smoke test invokes an actual global shim from a temporary prefix and exercises SQLite, MCP, both generated configurations, hook capture and restoration, and disconnect.

## Package the optional Rust executable

Build and verify the release binary on its target operating system, then pass `--native` to the staging script. That flag takes the local release build for the current platform and architecture and limits the package to that target. The installed CLI checks the packaged target, release version, length, and SHA-256 before starting it. Staging calls the executable's version probe and records the Git commit, Rust toolchain, and Cargo.lock digest in `native/<target>/build.json`. An archive checkout without Git metadata records a null commit. GitHub staging requires the checkout SHA to match the workflow. The package does not fetch native executables during runtime.

| Target      | Candidate layout                      |
| ----------- | ------------------------------------- |
| Windows x64 | `native/win32-x64/ctxflow-daemon.exe` |
| Linux x64   | `native/linux-x64/ctxflow-daemon`     |
| Linux ARM64 | `native/linux-arm64/ctxflow-daemon`   |
| macOS ARM64 | `native/darwin-arm64/ctxflow-daemon`  |
| macOS x64   | `native/darwin-x64/ctxflow-daemon`    |

These layouts are staging targets. Support depends on actually building and exercising the matching artifact. The CI matrix covers all five proposed targets and requires native interoperability and a packed installation on each. The packages use per-target tarballs with npm OS and CPU constraints. [Native CI and platform status](native-ci.md) A normal user of a verified native artifact does not need Cargo. Install the standard Microsoft C++ build tools and Windows SDK for a Windows source build.

A checksum detects mismatch against the package manifest. A manual default-branch workflow can create and verify GitHub build attestations for tested tarballs and binaries. Platform signing and macOS notarization require publisher identities. A future authorized public npm release from a public repository can use npm trusted publishing with OIDC and automatic provenance. The candidate is private and unpublished. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Run `ctxflow daemon stop` to stop the running runtime, then `ctxflow daemon start --node` to switch to Node on the same SQLite data. Use `ctxflow daemon start --native` when Rust is required explicitly, including from a source checkout with a local build. [Native migration and troubleshooting](phase-1.5-migration.md)

For an authorized signed release, apply platform signing to the release binary before staging. Staging measures the exact bytes npm will distribute. Repack and rerun the installation smoke test after any change to those bytes, then attest the finished artifacts. Keep signing identities in the publishing environment.

## Profile a hook locally

Set `CTXFLOW_HOOK_PROFILE=1` in the test process or run `node tests/bench-live.ts 5` after building. The opt-in profile writes structured durations and peak RSS to stderr. It contains no prompts, paths, evidence, or credentials. The benchmark distinguishes a fresh hook subprocess from the warm service path with modules and SQLite already open in one process.
