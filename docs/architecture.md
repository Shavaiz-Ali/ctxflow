# Architecture

The native and Node coordination runtimes share a single-instance lock and SQLite data store. The CLI validates matching native build metadata before using the default packaged Rust runtime. [Native verification and release gates](native-ci.md)

## Entry points

The hot hook launcher imports only lifecycle decoding and path validation. Accepted payloads load a separate compiled runtime bundle with the storage and context engine. SQLite's native addon and shared schema library remain external. Timing-only diagnostics are opt-in. TypeScript and Drizzle still own context writes and schema changes.

## Runtime boundaries

The TypeScript CLI and MCP server resolve project identity, run migrations, and read or write durable context through the existing core, storage, context-engine, and sync packages. Agent adapters retain project configuration and executable detection. CLI inspection and MCP reads work without an active daemon.

The Rust daemon uses Tokio for local IPC and limits connection count, message size, and request duration. It coordinates multiple projects and tracks live sessions in memory. Rust reads the SQLite schema version, event position, and registered records. TypeScript and Drizzle remain the sole owner of schema migrations and durable writes. The shared legacy daemon lock excludes concurrent native and Node instances in the same installation data directory.

The `ctxflow-ipc` crate and TypeScript IPC client implement the [v1 JSON contract](../protocol/v1/README.md). Windows uses a current-user named pipe with remote clients rejected. Unix uses a private socket and peer credentials. Rust is used for the background process and native transport controls. TypeScript retains the existing application services. Source and Node-only builds default to Node. A bad native checksum blocks automatic launch. The explicit `--node` compatibility path retains the shared lock.

## Project, branch, and worktree identity

Read-only Git plumbing resolves the repository root, common directory, worktree metadata, attached branch, and HEAD commit. The canonical common directory ties linked worktrees to one UUID. Independent clones have different common directories, regardless of remote URL. A Phase 1 registration keyed by path keeps its UUID when confidently matched. Multiple matching UUIDs stop association without merging or deleting either registration. Back up the data directory and list the UUIDs and root paths in `projects` before resolving such ambiguity. Existing histories can be read by UUID through the storage API while the repository association remains unresolved.

A worktree has its own UUID, Git metadata directory, path, branch, commit, and observation time. A branch also has its own UUID. Checkout and commit changes update observations. If an observed local ref disappears, history remains archived. Ref recreation after observed deletion gets a new tracked ID. Renames without a trustworthy continuity signal preserve the original branch history and track the new ref separately. A delete-and-recreate with no intermediate observation cannot be distinguished reliably from movement of the same ref. Moving a primary checkout with a different common path requires identity review. Detached HEAD has no current branch ID.

## SQLite and attribution

The Phase 1 database migrates in place via the original append-only TypeScript migration runner. Schema v2 adds the common directory, branches, worktrees, branch checkpoints, starting branch and activity metadata on sessions, and event and entry attribution. Project IDs, record IDs, timestamps, sequence numbers, and existing snapshots survive. Historic branch and worktree columns remain null where earlier records lacked metadata.

An agent session keeps its starting branch and worktree. Explicit capture re-inspects Git and records the checkout and observed HEAD for each event. The commit identifies the base observed at capture time. An attributed entry may describe uncommitted work. Project-scoped data is shared explicitly, branch scope is isolated, and session scope keeps the session and event-level branch. Legacy entries with null scope retain their historical status.

## Checkpoints and reads

A branch capture writes the context entry, its typed event, session activity, and a branch checkpoint in one SQLite transaction. Checkpoints hold the branch and project IDs, creation time, observed HEAD, last included event sequence, and ordered IDs for up to 200 recent branch entries. Sources stay addressable. The renderer uses explicit recorded task states and displays unknown task information as unavailable. Agent statements remain reported observations, and a Git HEAD observation verifies only which commit was checked out.

CLI commands default to the current branch and shared entries. A detached or untracked checkout defaults to shared entries. Explicit branch selection and session history apply branch filters and report when the session has activity elsewhere. MCP resolves the current checkout again for each context query, with explicit cross-branch selection available. Both interfaces expose attribution and avoid Git mutations.

## Ranked reads

`ContextWorkflow.retrieve` binds the registered checkout and uses a read transaction. `retrieveContext` uses the existing visibility predicate, project key, active Git identity and scope filters before pagination. Project evidence is shared. Branch evidence requires the current tracked branch. Session rows additionally require a selected session in this worktree and the same branch or detached commit. Legacy unscoped rows with no session follow their branch attribution. Keep the newest 32 records per category and eligible scope. This is the entire input when there are no query terms or file hints.

With hints, only a full page qualifies for further reads. Seek below the last creation time and ID in batches of 96, up to 512 eligible rows including the initial page. Each batch reuses the same scope and redaction predicates in the same read transaction. The cursor is transient and independent of delivery. The cap bounds rows returned to TypeScript. SQLite may examine more index entries.

Keep up to 16 additional matching groups per category and scope, ordered by the query and file points below, then time and ID. We keep the 32 recent slots independent so an unsuccessful search still gives a useful overview. Keep visible replacement links during selection even when the replacement uses different words. Once 16 distinct active older groups achieve the maximum possible hint score, finish reading their timestamp boundary before stopping. A lower ID at the same time can still replace a match. The 512-row ceiling still applies. A single page of frequent terms therefore need not trigger a full search. After combining scopes, apply the normal ranking, output limit and byte budget.

Group exact text, category, state, reference and verification in the same scope. An authorized legacy row without an explicit scope or session uses its branch or project scope. Preserve duplicate IDs and sources when space permits. A decision with `supersedes:<uuid>` may replace an earlier or simultaneous decision in the same visible scope. Compare the linked record's timestamp even when a newer duplicate represents its group. A valid replacement retires that group from the ranked view. Unusable links expose no target. If active decision groups in one scope share a reference or replacement target and disagree on content, every group in that set carries a possible conflict flag. Provenance differences alone do not signal disagreement. This mechanism cannot infer contradictions from prose. History, startup revision keys and snapshot membership retain their existing meanings.

Use fixed points for reproducibility. Constraints start at 27, decisions 25, issues 18, handoff notes 16, tasks 12, progress 6 and file changes 4. Add the rounded fraction of distinct lowercase Unicode letter/number query terms present in text or reference times 54. An exact path reference adds 60 (optional line and column), otherwise a path in text adds 32. Pending adds 16 and completion subtracts 8. Current worktree adds 3, branch scope 2 and session scope 4. The newest four active groups receive 6, decreasing by 1 per four groups to zero. Break ties by descending creation time then descending ID. Empty hints contribute zero.

Count compact UTF-8 JSON plus a newline at approximately four bytes per token, including escaped text, notice and metadata. MCP transport framing and duplicate representations are outside this estimate. Keep ranked groups in order. If necessary, drop additional origins with a count, then withhold the entire statement. Skip a group if even its required attribution cannot fit. `truncated` covers the output limit or budget, independent of the candidate window. This path has no live cursor or acknowledgment.

## Phase 2 artifacts

Schema v3 appends capture provenance, snapshot details, and handoff branch and provider metadata to the existing tables. It allows a nullable source session for manual handoffs. Migration preserves record IDs, earlier evidence, and event ordering. The CLI and MCP use the same context workflow service. Each write is checked against the canonical worktree and logical project, and the MCP server binds both at startup.

Captures append reported evidence and a linked event. An explicit branch override saves the checkout branch and commit separately from the target branch. Duplicate submissions with the same attribution and text reuse the original record. Snapshots store ordered entry IDs, source event ranges, a branch and commit observation, and last recorded activity. Handoff creation saves the snapshot and handoff together within one transaction. Provider metadata is independent of project and branch identity. Resume is read-only. It combines the selected branch's context and checkpoint with an exact or latest relevant handoff.

Snapshot and handoff output projects stored evidence into bounded sections. Explicit pending and completed states remain reports. Git reachability compares the saved source commit with the current checkout using local objects, and working-tree verification remains unknown.

## Phase 3 automatic capture

Schema v4 adds project capture settings, reversible integration records, normalized hook receipts, and source metadata for automatic checkpoints. The TypeScript hook worker validates its installation against the current worktree and checks consent before using the same SQLite transaction path as explicit capture. Narrow Git observations attribute each receipt without reconciling unrelated refs. Receipt rows preserve the observed time separately from receipt order.

Schema version 5, record version 3, IPC v1 and doctor formatVersion 1 are independent contracts. Setup stores a pending integration record before applying project file changes. Hook execution becomes active only after the installation finishes and project capture is enabled. Provider payload adapters pass bounded, structured facts to the worker. A synchronous startup hook returns prioritized evidence through the provider's documented context field, with a strict local output cap. The worker runs independently of the daemon.

## Live coordination

The TypeScript `BranchContext` API provides `startSession`, `capture`, and `endSession` for integration through supported agent interfaces. The daemon verifies IPC registration and event notifications against committed records. Schema v5 records live observations, branch-scoped acknowledgement cursors, project pause and lease settings, and warning acknowledgements. The SQLite writer pulses a bounded wake file after its outermost successful context transaction. The daemon wakes scoped IPC subscribers and returns event references. A final indexed read handles missed wakeups. The current lease supplies project, branch, and worktree scope. SQLite remains the durable source for offline capture, replay, and refresh.

Both adapters refresh at UserPromptSubmit. A refresh stages an offer and advances the cursor after the local hook writer confirms output. MCP and CLI clients acknowledge offers explicitly. The live replay horizon bounds automatic work while preserving older evidence for explicit history reads. The optional watcher is a bounded signal for changes to one registered worktree's HEAD. It ingests no file content.

## Recovery boundaries (unreleased)

Provider files and SQLite cannot commit atomically. Before approved removal, the installation becomes pending with `ready=0` and a removal marker in its existing plan. Retrying compares original ownership against current files. A residual command is preserved and must be reviewed. Project-wide consent stays separate. The daemon wake file is a hint after commit. Failed output leaves a retryable offer. An acknowledgement records local delivery only, with no inference about a model's use of the data.
