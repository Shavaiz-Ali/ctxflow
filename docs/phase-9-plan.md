# Phase 9 hardening

Start at `6e574dddcb37c7d68a9533bf2cf95e5c308e012c` on master. This is a candidate only. No version, migration, protocol or host-support promotion.

| Problem                                                                              | Change                                                                                                                    | Verification                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Disconnect preserved an edited command but deleted ownership and returned success    | Pending disabled plan before edits, removal marker, compare before replace and rollback                                   | A01–04                                  |
| Doctor returned 0 for the same changed hook that failed JSON                         | One assessment with a temporary write probe, allowlisted issues and renderer                                              | A05                                     |
| Unknown storage failure and future-schema journal change                             | Typed causes, preflight before WAL, snapshot validation                                                                   | A08–10                                  |
| Only the stable upgrade was exercised in release preparation                         | Both exact registry baselines in each existing native packaging job, relocated prefix and older reader                    | A06–07, A14                             |
| Missed output and replay edge cases lacked direct evidence                           | Inject failed stdout, obstruct the wake file, page through a small budget                                                 | A11–15                                  |
| An npm success followed by GitHub failure could cause a duplicate submission         | Serialize across package versions, require digest, reconcile signed identity and asset hashes, forbid submission on rerun | A16–18                                  |
| Guidance called a public beta unpublished and described native selection incorrectly | Align CLI, security, architecture, release and MDX instructions with published channels and label unreleased work         | [Verification](phase-9-verification.md) |

## PR #14 review pass

The review started from `c2edc41faee9f79cd3a6008656b40b8e2ff407c7`. The existing Phase 9 acceptance rows also cover the following cases.

| Finding                                        | Change                                                                                       | Verification |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------ |
| Different versions could race to publish       | One package lock on the protected job covers registry reads through finalization             | A18          |
| Locale sorting put stable below its prerelease | Use SemVer precedence for supported stable and beta.N forms in both publication and recovery | A16–18       |
| Windows permission checks missed a deny ACL    | Create and remove a unique empty child in the shared doctor assessment                       | A05          |
| A read-only database appeared unregistered     | Read project membership before assessing write readiness                                     | A05, A09     |
| Private-mode rejection lost its cause          | Emit EACCES and map it to access_denied                                                      | A05, A09     |
| Backup opened unchecked SQLite sidecars        | Apply the storage file policy to snapshot sources and verification                           | A10          |

Do not use the historical beta as a release target. Authenticated live host checks, new provider claims, native signing, a distribution version and any public release are outside this PR.
