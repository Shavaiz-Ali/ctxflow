# Release and recovery

[Install from npm](quickstart.md) for ordinary use. The public packages are 0.1.0 (default) and 0.2.0-beta.2 (beta). Leave their tags, bytes and release records intact. The following source and workflow instructions are for maintainers.

## Build and install the candidate

Use Node.js 24.14 or later in the Node 24 line, or Node.js 26, and pnpm 11.25.0. The source build also needs Git.

```sh
pnpm install --frozen-lockfile
pnpm build
node scripts/stage-release.ts ./release-stage
cd release-stage
npm pack --ignore-scripts
cd ..
npm install --global --ignore-scripts ./release-stage/getctxflow-cli-0.2.0-beta.3.tgz
ctxflow --version
```

Run `ctxflow init`, `ctxflow connect --all`, `ctxflow capture enable`, and `ctxflow doctor` in the new project. Review the generated hooks in each host. If you move from a source checkout to an installed package, use `ctxflow disconnect --all` followed by `ctxflow connect --all` to update the managed absolute paths. Disconnecting preserves the database.

[Disconnect and uninstall safely](quickstart.md#upgrade-disconnect-or-uninstall)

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

The public package combines all five verified targets. CI also exercises platform-specific archives with OS and CPU constraints. [Native CI and platform status](native-ci.md) A normal user of a verified native artifact does not need Cargo. Install the standard Microsoft C++ build tools and Windows SDK for a Windows source build.

A checksum detects mismatch against the package manifest. A manual default-branch workflow can create and verify GitHub build attestations for tested tarballs and binaries. Platform signing and macOS notarization require publisher identities. Publishing uses GitHub Actions OIDC and npm provenance. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Run `ctxflow daemon stop` to stop the running runtime, then `ctxflow daemon start --node` to switch to Node on the same SQLite data. Use `ctxflow daemon start --native` when Rust is required explicitly, including from a source checkout with a local build. [Native migration and troubleshooting](phase-1.5-migration.md)

For an authorized signed release, apply platform signing to the release binary before staging. Staging measures the exact bytes npm will distribute. Repack and rerun the installation smoke test after any change to those bytes, then attest the finished artifacts. Keep signing identities in the publishing environment.

## Profile a hook locally

Set `CTXFLOW_HOOK_PROFILE=1` in the test process or run `node tests/bench-live.ts 5` after building. The opt-in profile writes structured durations and peak RSS to stderr. It contains no prompts, paths, evidence, or credentials. The benchmark distinguishes a fresh hook subprocess from the warm service path with modules and SQLite already open in one process.

## Windows application control

The package validates the executable digest and build manifest before launch. A Windows application-control policy can still block an unsigned executable. Check the Code Integrity operational log and use `ctxflow daemon stop` followed by `ctxflow daemon start --node` for a supported local fallback. The current Windows candidate has GitHub build provenance and lacks an Authenticode signature. Sign and timestamp the binary with an approved publisher identity before staging, then rerun the packed tests and regenerate checksums and attestations. [Microsoft App Control signing guidance](https://learn.microsoft.com/en-us/windows/security/threat-protection/windows-defender-application-control/use-code-signing-to-simplify-application-control-for-classic-windows-applications)

## Prepare the beta

1. After the approved release-preparation PR merges, confirm post-merge CI passes. Manually run **CI** on the resulting `master` commit to build, test and attest the native inputs. Wait for all eight matrix jobs and the attestation job.
2. Run **Prepare or publish beta** on the same branch with the completed CI run ID, an empty tag, an empty `approved_sha256`, `publish=false` and `finalize_only=true`. The workflow verifies all ten attested native inputs and their hashes. It assembles one universal tarball, installs it on all five targets, checks the upgrade from both published baselines and verifies that npm uninstall preserves SQLite. Download `prepared-ctxflow-beta` within 30 days.
3. Verify the version, the five native build manifests and their source commit. Independently hash the prepared tarball and compare it with `SHA256SUMS`. Record both workflow IDs, the commit and the digest for separate maintainer approval before tagging or publishing. [Beta release notes](beta-release-notes.md)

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

## Recover publication (unreleased workflow)

For a **future** version, approve the dry-run digest and annotated tag separately. Use the approved master commit, its attested CI run ID, matching tag and `approved_sha256`. After authorization enable `CTXFLOW_BETA_PUBLICATION`, request `publish=true` and select `finalize_only=false` only for a confirmed new publication. Review the protected npm-beta deployment. A different assembled digest blocks publication. Preparation and nonpublishing matrix tests need no npm credentials.

Preparation can run concurrently. The protected publish job takes one package-wide lock before registry preflight and holds it through GitHub finalization. An absent version can be submitted once with OIDC and provenance only if its channel is empty or behind it in SemVer precedence. A stable version outranks a beta of the same core version. Beta numbers compare numerically. Network, authentication, rate-limit and unknown results do not authorize submission. Existing bytes must match npm integrity, Trusted Publisher identity, signed workflow provenance and commit. The job never edits dist-tags. A newer channel stays in place.

If npm may have accepted the package, **rerun only the publish job on the original run** with its retained artifact and protected approval. Every rerun is verification-only for npm. Do not rerun preparation or dispatch from a later master. After bounded visibility checks it can finish only missing GitHub work. Matching assets are reused. Conflicts require manual investigation. If the artifact expires or verification stays ambiguous, stop and preserve the evidence. Confirm genuine absence and obtain a fresh approval before any new submission. Never retry a completed historical release.
