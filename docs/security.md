# Security and privacy

## Trust boundaries

CtxFlow accepts structured input through TypeScript and MCP, validates it with Zod, and treats stored text and source references as data. Source references are labels. CtxFlow does not open them or run commands embedded in context. Capture accepts explicit input or structured facts from opt-in project hooks. CtxFlow does not read project file contents, shell history, credential files, `.env` contents, or transcripts. Adapter configuration detection reads only the named project files and refuses symlinked configuration components. Optional version checks run eligible executables discovered on the trusted PATH and skip project-local binaries and Windows shell shims.

A local MCP client can explicitly read and write context for the configured project. Write tools check the canonical workspace and project UUID before persistence, reject unexpected project or filesystem inputs, and bound content and retrieval sizes. Configure a server only for a trusted workspace. Provider labels describe the configured host or a recorded session. They do not authenticate the origin of an individual statement. Host settings determine whether that content reaches an agent or provider. Use the setup command to print configuration for review before merging it into an agent's files. CtxFlow does not require an account and has no telemetry or cloud transport.

## Automatic capture

Installation previews project files and requires confirmation. The hook worker checks the registered project, canonical checkout, provider, installation record, and capture setting before writing. A supported host's lifecycle notification and structured tool metadata supply evidence of what the host reported. The worker ignores prompts, tool output text, patch bodies, environment values, and transcript references. Send no secrets through explicitly authored context. See [capture controls and filtering](automatic-capture.md).

New CLI and MCP capture rejects text and source references matching known credential patterns before persistence. Existing history stays intact and the automatic context renderer continues to filter matching legacy text. The hook input deadline and byte limit fail open with a static diagnostic. Opt-in profiling records numeric timings and peak RSS on stderr.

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
