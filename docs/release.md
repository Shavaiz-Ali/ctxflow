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

## Windows application control

The package validates the executable digest and build manifest before launch. A Windows application-control policy can still block an unsigned executable. Check the Code Integrity operational log and use `ctxflow daemon stop` followed by `ctxflow daemon start --node` for a supported local fallback. The current Windows candidate has GitHub build provenance and lacks an Authenticode signature. Sign and timestamp the binary with an approved publisher identity before staging, then rerun the packed tests and regenerate checksums and attestations. [Microsoft App Control signing guidance](https://learn.microsoft.com/en-us/windows/security/threat-protection/windows-defender-application-control/use-code-signing-to-simplify-application-control-for-classic-windows-applications)

## Future beta promotion

Check that the intended publisher controls `@ctxflow` and can publish `@ctxflow/cli`. An anonymous E404 confirms the candidate is not publicly retrievable and provides no ownership evidence. Configure the npm trusted publisher for the exact repository, `release.yml` workflow and `npm-beta` environment. Add required reviewers and keep the `CTXFLOW_BETA_PUBLICATION` repository variable disabled until publication is authorized. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Use a matching Cargo, workspace, and npm version. To preview a candidate before approval, use the successful attested CI run on the same `phase-7-release` revision, leave the tag empty and keep publication disabled. **Prepare or publish beta** verifies the source commit, registry version availability, provenance and SHA-256. It checks the npm archive contents and executable modes before the Linux clean-install, runtime rollback and uninstall checks. The prepared artifact is retained for 30 days.

To publish later, create the matching version tag only after approval. Run **CI** manually on that default-branch revision to generate provenance. Then dispatch **Prepare or publish beta** with the tag, the successful CI run ID, and publication disabled first. Review the resulting package and checksum.

After reviewing the dry run, use the protected environment and an explicit publication dispatch to promote the same candidate. The publish job uses npm OIDC and verifies npm's reported integrity and distribution tag before creating a GitHub prerelease with the artifact and checksum. Version `0.1.0` uses `latest` so `npm install -g @ctxflow/cli` installs it. Versions with a `-beta.N` suffix use the npm `beta` tag. If npm succeeds and GitHub release creation fails, verify the published npm integrity first and recover the GitHub release separately. Never rerun publication for an existing npm version.

GitHub Actions use pinned commits for maintained first-party actions. Review updates against the upstream release and rerun CI when changing a pin. The package build uses the frozen pnpm lock, locked Cargo dependencies, and independent checksum and provenance validation of every native archive and binary. For a `@ctxflow/cli` package with no package settings in npm, the scope owner must establish the approved first-publish path before the trusted publisher can be configured. npm staging can create a public placeholder and requires separate authorization for this repository. [npm staged publishing](https://docs.npmjs.com/staged-publishing/)
