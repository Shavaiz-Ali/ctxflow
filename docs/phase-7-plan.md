# Phase 7 release plan

Phase 7 starts from `53c5bfc288a93afd9e27664607d39a9848f3fbd5`, the verified Phase 6 fast-forward. The workspace, CLI, Cargo workspace and native staging use `0.1.0`. CI supplies five per-target npm archives and binaries. The manual `master` run verified provenance for all ten subjects. The Linux-assembled Phase 6 universal archive successfully selected Rust and ran the explicit Node fallback against the same SQLite data. [Default-branch CI](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/48268819897) · [Native provenance](https://github.com/Shavaiz-Ali/ctxflow/actions/runs/48268826068)

The existing release workflow requires a tag even for preparation and has limited validation of the combined npm archive. GitHub confirmed repository administration access and no `npm-beta` environment, publication flag, `v0.1.0` tag, or existing release. The anonymous npm registry returned 404 for `@ctxflow/cli@0.1.0`. That response provides no evidence of scope ownership, publishing permission, or trusted publisher configuration. Windows Application Control blocked the unsigned native candidate on the workstation. The Node fallback was verified there.

1. Keep the universal archive and five verified native targets. Validate exact release metadata, package contents, executable modes, and installed runtime selection.
2. Permit a tag-free verification dispatch on the release branch. Require trusted CI provenance for the exact release commit. Keep the default branch, exact tag, guarded environment, and explicit authorization requirements for any future publication.
3. Verify registry availability without writes and document first-publish authentication, protected approvals, partial release recovery, and the Windows signing blocker.
4. Run fresh packed acceptance, check upgrade, rollback and agent continuity, and collect immutable hashes and hosted evidence. Record the remaining publication decisions in the preflight report.

The npm organization owner selected `@getctxflow/cli` for `0.1.0`. Keep internal workspace IDs and executable names stable. The release preflight builds a public-ready archive without contacting npm for writes, then installs that exact archive on all five targets before any publishing approval can run.
