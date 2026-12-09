# Phase 6 implementation plan

The audit found that project registration already migrates SQLite and resolves Git identity. Hook installation already previews and reverses managed edits. The gaps are first-run guidance, an explicit setup command, a shareable diagnostic format, and evidence about the quality of startup context.

1. Compose registration, provider previews, capture consent, and managed configuration checks into guided setup. Preserve the existing commands.
2. Add an allowlisted diagnostic report and clearer recovery guidance. Keep record removal project-scoped and explain retained evidence references.
3. Exercise the production startup selector with deterministic project and worktree fixtures. Improve current-branch ranking and handle explicitly superseded decisions without hiding legacy evidence from manual queries.
4. Test a packed installation, upgrades, agent continuity, and native rollback. Document installation, local storage, and Windows application control.
5. Prepare the private candidate metadata and release gates. Record actual verification and the authorization, namespace, and signing requirements for any future publication.
