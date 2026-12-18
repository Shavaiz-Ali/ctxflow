# Phase 9 hardening

Start at `6e574dddcb37c7d68a9533bf2cf95e5c308e012c` on master. This is a candidate only. No version, migration, protocol or host-support promotion.

| Problem                                                                              | Change                                                                                                            | Verification                            |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Disconnect preserved an edited command but deleted ownership and returned success    | Pending disabled plan before edits, removal marker, compare before replace and rollback                           | A01–04                                  |
| Doctor returned 0 for the same changed hook that failed JSON                         | One read-only assessment, allowlisted issues and renderer                                                         | A05                                     |
| Unknown storage failure and future-schema journal change                             | Typed causes, preflight before WAL, snapshot validation                                                           | A08–10                                  |
| Only the stable upgrade was exercised in release preparation                         | Both exact registry baselines in each existing native packaging job, relocated prefix and older reader            | A06–07, A14                             |
| Missed output and replay edge cases lacked direct evidence                           | Inject failed stdout, obstruct the wake file, page through a small budget                                         | A11–15                                  |
| An npm success followed by GitHub failure could cause a duplicate submission         | Serialize by version, require digest, reconcile signed identity and asset hashes, forbid submission on rerun      | A16–18                                  |
| Guidance called a public beta unpublished and described native selection incorrectly | Align CLI, security, architecture, release and MDX instructions with published channels and label unreleased work | [Verification](phase-9-verification.md) |

Do not use the historical beta as a release target. Authenticated live host checks, new provider claims, native signing, a distribution version and any public release are outside this PR.
