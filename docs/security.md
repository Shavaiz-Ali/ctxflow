# Security and privacy

## Trust boundaries

CtxFlow accepts structured input through TypeScript and MCP, validates it with Zod, and treats stored text and source references as data. Source references are labels. CtxFlow does not open them or run commands embedded in context. Capture accepts explicit input or structured facts from opt-in project hooks. CtxFlow does not read project file contents, shell history, credential files, `.env` contents, or transcripts. Adapter configuration detection reads only the named project files and refuses symlinked configuration components. Optional version checks run eligible executables discovered on the trusted PATH and skip project-local binaries and Windows shell shims.

A local MCP client can explicitly read and write context for the configured project. Write tools check the canonical workspace and project UUID before persistence, reject unexpected project or filesystem inputs, and bound content and retrieval sizes. Configure a server only for a trusted workspace. Provider labels describe the configured host or a recorded session. They do not authenticate the origin of an individual statement. Host settings determine whether that content reaches an agent or provider. Use the setup command to print configuration for review before merging it into an agent's files. CtxFlow does not require an account and has no telemetry or cloud transport.

## Automatic capture

Installation previews project files and requires confirmation. The hook worker checks the registered project, canonical checkout, provider, installation record, and capture setting before writing. A supported host's lifecycle notification and structured tool metadata supply evidence of what the host reported. The worker ignores prompts, tool output text, patch bodies, environment values, and transcript references. Send no secrets through explicitly authored context. See [capture controls and filtering](automatic-capture.md).

New CLI and MCP capture rejects text and source references matching known credential patterns before persistence. Existing history stays intact and the automatic context renderer continues to filter matching legacy text. The hook input deadline and byte limit fail open with a static diagnostic. Opt-in profiling records numeric timings and peak RSS on stderr.

## Explicit retrieval (unreleased)

Use non-sensitive task descriptions. Shell history, process listings and MCP clients may retain arguments. CtxFlow does not store or log the query, read hinted files, contact a model or acknowledge events for this operation. Existing high-signal credential checks reject suspect inputs and suppress matching evidence before grouping. Pattern matching can miss secrets. A permitted host can forward returned records to its model provider. Treat evidence and references as untrusted data.

The current checkout controls the project and active branch. Session evidence requires a matching session and worktree, with the configured provider checked where present. MCP clients cannot supply a different session through this tool. A local operator with database access can inspect history independently. Logical forgetting filters future results and cannot revoke copies already delivered.

## Live delivery

A live watch requires the registered project and an active session lease. The daemon derives that session's branch and returns bounded event references. It does not send text, provider tool output, or prompts. MCP pulls and private cursor offers are bound to the configured project and applicable provider or session. Hook refresh checks the automatic capture setting and project pause, preserves branch isolation, and applies secret-pattern filtering before output. Cursor acknowledgements describe local adapter exposure or explicit receipt.

## Storage and permissions

`ctxflow status` locates SQLite. `ctxflow branches` shows Git histories and worktrees, `ctxflow sessions` shows leases and cursors, and `ctxflow sync conflicts` shows coordination warnings. `ctxflow context`, `ctxflow records`, `ctxflow checkpoints`, and `ctxflow resume` expose saved evidence and references in the current project.

`ctxflow forget <entry-id>` requires explicit confirmation in the current project. It redacts the entry and appends a deletion event in one transaction. Snapshots, checkpoints, and handoffs retain their evidence IDs, while resolution omits the redacted entry. Event history may retain structural metadata. Existing exports, SQLite backups, WAL pages, and context already delivered to an agent can retain earlier content. This command provides logical removal from CtxFlow views, with no guarantee of physical erasure.

`ctxflow doctor --report` prints an allowlisted JSON summary and never uploads it. Review it before putting it in a public issue. It contains technical environment fields, state categories, and aggregate counts. It excludes paths, project and session identifiers, environment values, provider configuration text, and stored context.

| Platform | Default location                                                         |
| -------- | ------------------------------------------------------------------------ |
| Linux    | `$XDG_DATA_HOME/ctxflow` if absolute, otherwise `~/.local/share/ctxflow` |
| macOS    | `~/Library/Application Support/CtxFlow`                                  |
| Windows  | `%LOCALAPPDATA%\CtxFlow`                                                 |

`ctxflow status` shows the effective directory. An absolute `CTXFLOW_DATA_DIR` overrides it. Unix creates CtxFlow directories with owner-only access and regular data files with mode 0600. On Windows, keep the data directory in a user profile with private inherited ACLs, especially when setting an override. SQLite may create `-wal` and `-shm` sidecars. Use SQLite-aware backup procedures. Project config contains an ID and version, and `.ctxflow/` can be ignored in source control.

## IPC and limitations

The daemon opens no TCP listener. The Rust daemon uses an owner-private Unix socket with a same-user peer credential check. On Windows it sets an owner-only named-pipe security descriptor and requests kernel rejection of remote clients. The endpoint file contains the pipe address. The compatibility Node daemon authenticates Windows requests with a per-connection HMAC and relies on the data directory's inherited ACLs.

IPC validates version, request ID, and payload shape. The Linux and macOS CI gates check a kernel permission denial with a separate local UID. The Windows CI gate checks for access denied from a temporary account with a distinct SID. The CLI validates an installed native binary against the package manifest before execution. Verify CI attestation against the expected repository before installing a candidate. [Native CI and artifact verification](native-ci.md)

The daemons accept only the fixed coordination protocol. Native session and event notifications must match committed records. The optional watcher observes only notifications for HEAD in one registered Git metadata directory. It does not read HEAD, file contents, transcripts, or credentials. Git inspection uses read-only plumbing with repository overrides removed from the inherited environment.

Local administrators and other programs running as the same user are trusted at this boundary. SQLite data is plaintext and CtxFlow does not track field-level secrets. Secure deletion, per-client access controls, and encryption at rest remain possible future improvements.

## Validate a SQLite backup

Use the Phase 9 source checkout with dependencies installed and `pnpm build` complete. This helper reads schema 5 using SQLite's online backup API, including committed WAL pages. It creates a new private destination and checks schema, integrity and foreign keys. Choose a trusted private parent outside the source directory. Use a fresh path on each run. First record the absolute directory from `ctxflow status` in the intended project.

Unix shells

```sh
data="/absolute/path/from-status"
copy="$HOME/ctxflow-backup-01"
node packages/storage/backup.ts create "$data" "$copy"
node packages/storage/backup.ts verify "$copy"
```

Windows PowerShell

```powershell
$data = 'C:\absolute\path\from-status'
$copy = Join-Path $HOME 'ctxflow-backup-01'
node packages/storage/backup.ts create $data $copy
node packages/storage/backup.ts verify $copy
```

Never copy just `context.sqlite` from a live directory. The daemon, CLI, MCP clients and hooks can all participate in ongoing work. Keep a separate record of checkout paths, `.ctxflow/project.json`, provider settings and approvals. Stored ownership and consent in a snapshot may differ from the files currently on disk.

For recovery, keep all writers and hosts stopped, preserve the original directory and verify the backup separately. Make a second validated copy in a new private directory using the same create command with the backup as source. Use an absolute `CTXFLOW_DATA_DIR` pointing at that copy in a dedicated shell to inspect `ctxflow status`, `ctxflow integrations` and `ctxflow context` from the original checkout. Keep the original database and backup untouched. Reconcile launch paths and consent before enabling any host. Validation never connects agents or restores files. A failed check means stop and find a known-good copy. Use a matching CLI with a pre-upgrade snapshot for rollback. Arbitrary downgrades and identity reassignment are unsupported.

Full deletion is separate. Verify the absolute directory and every project using it, stop all writers, disconnect in each worktree and preserve a verified backup. Only then remove the intended local data directory yourself. Review project and host files separately. Neither logical forget nor file removal guarantees physical erasure.
