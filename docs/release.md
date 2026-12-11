# Release candidate installation

CtxFlow stages `@getctxflow/cli` and exposes the `ctxflow` executable. The upcoming candidate is `0.2.0-beta.2` and targets the npm `beta` dist-tag. The public `latest` dist-tag points to `0.1.0`.

## Build and install the candidate

Use Node.js 24.14 or later in the Node 24 line, or Node.js 26, and pnpm 11.25.0. The source build also needs Git.

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/stage-release.ts ./release-stage
cd release-stage
npm pack --ignore-scripts
cd ..
npm install --global --ignore-scripts ./release-stage/getctxflow-cli-0.2.0-beta.2.tgz
ctxflow --version
```

Run `ctxflow init`, `ctxflow connect --all`, `ctxflow capture enable`, and `ctxflow doctor` in the new project. Review the generated hooks in each host. If you move from a source checkout to an installed package, use `ctxflow disconnect --all` followed by `ctxflow connect --all` to update the managed absolute paths. Disconnecting preserves the database.

If you installed the earlier private `@ctxflow/cli` candidate, disconnect its managed hooks in each configured project, then run `npm uninstall -g @ctxflow/cli` to free the global command. Install the new tarball and run `ctxflow setup` again to update the paths while keeping the existing SQLite data.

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

## Windows application control

The package validates the executable digest and build manifest before launch. A Windows application-control policy can still block an unsigned executable. Check the Code Integrity operational log and use `ctxflow daemon stop` followed by `ctxflow daemon start --node` for a supported local fallback. The current Windows candidate has GitHub build provenance and lacks an Authenticode signature. Sign and timestamp the binary with an approved publisher identity before staging, then rerun the packed tests and regenerate checksums and attestations. [Microsoft App Control signing guidance](https://learn.microsoft.com/en-us/windows/security/threat-protection/windows-defender-application-control/use-code-signing-to-simplify-application-control-for-classic-windows-applications)

## Prepare the beta

1. Manually run **CI** on the candidate branch to build, test and attest the native inputs for its exact commit.
2. Run **Prepare or publish beta** on the same branch with the completed CI run ID, an empty tag and `publish=false`. The workflow verifies all ten attested native inputs and their hashes. It assembles one universal tarball, installs it on all five targets, checks the upgrade from the published `0.1.0` and verifies that npm uninstall preserves SQLite. Download `prepared-ctxflow-beta` within 30 days.
3. After merge approval, repeat both workflows from the resulting `master` commit. Verify the default-branch provenance and confirm the approved candidate SHA-256 against `SHA256SUMS`. [Beta release notes](beta-release-notes.md)

## Trusted publishing

On npmjs.com, open `@getctxflow/cli` → **Settings** → **Trusted publishing** → **GitHub Actions**. Confirm the current status and use these settings if the entry has expired or is missing:

| Setting           | Value               |
| ----------------- | ------------------- |
| GitHub owner      | `Shavaiz-Ali`       |
| Repository        | `ctxflow`           |
| Workflow filename | `release.yml`       |
| Environment       | `npm-beta`          |
| Allowed action    | Allow `npm publish` |

Time a replacement entry for the approved publishing window. npm expires newly configured publishers if they miss their first-use deadline. Keep the GitHub repository variable `CTXFLOW_BETA_PUBLICATION` unset during preparation. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

After separate tag and publication approval, annotate the exact verified `master` commit as `v0.2.0-beta.2` and push the tag. Enable `CTXFLOW_BETA_PUBLICATION` and dispatch **Prepare or publish beta** from `master` with that tag, its attested CI run ID and `publish=true`. The maintainer approves the `npm-beta` deployment. The workflow uses OIDC, publishes with `--tag beta`, checks the registry integrity and tag, then creates the GitHub prerelease. If npm succeeds and GitHub release creation fails, verify npm integrity and recover the GitHub prerelease separately.

GitHub Actions use pinned actions, a frozen pnpm lock and locked Rust dependencies.
