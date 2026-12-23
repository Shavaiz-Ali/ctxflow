# Development

For native work, install the standard platform C toolchain and Rust stable, then run `cargo build --locked --workspace`. Run the IPC tests with `CTXFLOW_REQUIRE_NATIVE=1` and follow the [native CI guide](native-ci.md) for packaging and runtime checks.

## Release verification

Build the workspace, stage a private tarball, and exercise it through an independent npm install. The [release guide](release.md) covers provider approvals, native artifact discovery, and cold and warm measurements. The public CI path uses synthetic hook inputs and local IPC. Real provider hosts can be tested using disposable, approved projects and an isolated loopback model fixture.

## Commands

| Command                          | Purpose                                                                     |
| -------------------------------- | --------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile` | Install the exact workspace dependencies.                                   |
| `pnpm build`                     | Build workspace packages in dependency order and emit declarations.         |
| `pnpm dev`                       | Build TypeScript and start the Node compatibility daemon in the foreground. |
| `pnpm test`                      | Build and run unit and integration tests.                                   |
| `pnpm typecheck`                 | Build declarations and check workspace and test types.                      |
| `pnpm lint`                      | Check Biome linting, formatting, and import order.                          |
| `pnpm format`                    | Apply safe Biome fixes and formatting.                                      |

Set `CTXFLOW_DATA_DIR` to an absolute private directory to isolate development data. Create separate test data with a temporary directory instead of reusing a developer database. On Unix, choose a short directory path if the daemon reports a socket path limit.

Source checkouts use the Node compatibility daemon by default. Stop it with Ctrl+C or `pnpm ctxflow daemon stop` in another terminal using the same `CTXFLOW_DATA_DIR`. For native development, install Rust stable and the platform C build tools, including Visual Studio Build Tools with the Desktop development with C++ workload and Windows SDK on Windows. Run `cargo build --locked -p ctxflow-daemon`, then `pnpm ctxflow daemon start --native`. The installed native package selects Rust automatically. `ctxflow status` identifies the responding runtime and process ID.

The source build produces `target/debug/ctxflow-daemon.exe` on Windows and `target/debug/ctxflow-daemon` on Linux and macOS. Use a build for the host OS and architecture. The CLI also checks the release directory. For a custom location, pass the absolute executable path in `CTXFLOW_DAEMON_BIN`. The Windows native build remains pending verification because this workstation lacks `link.exe` and Application Control blocked the alternative toolchain. The CI matrix requires native verification on Windows, Linux, and macOS. [Microsoft Rust setup](https://learn.microsoft.com/en-us/windows/dev-environment/rust/setup)

For the experimental watcher, pass `--watch-worktree <path>` to `daemon start` after running `ctxflow init` in that worktree. The watcher counts debounced HEAD changes without opening repository files.

The two daemon implementations share the same per-data-directory lock. Capture, snapshots, handoffs, and resume use SQLite directly and work while both are stopped.

Run `cargo fmt --all --check`, `cargo clippy --locked --workspace --all-targets -- -D warnings`, and `cargo test --locked --workspace`. Build the daemon before `pnpm test` to run the Rust-to-TypeScript transport test. Set `CTXFLOW_REQUIRE_NATIVE=1` to require that test instead of skipping it when the binary is absent.

## Branch inspection

```
ctxflow context
ctxflow context -b master --history --limit 30 --offset 0
ctxflow context -b main --session <uuid>
ctxflow context --all-branches --json
ctxflow branches
```

Run `ctxflow init` after upgrading an existing installation to apply the additive migration and associate the checkout. Init also tracks the currently attached branch. Archived branches remain selectable. If more than one historical branch has a given name, use the branch UUID from `ctxflow branches`.

## Ranked retrieval (unreleased)

```sh
ctxflow context --ranked
ctxflow context --query "rotate cookies" --file src/auth.ts --max-tokens 1024 --explain --json
ctxflow context --category task --limit 5
ctxflow capture decision "Rotate cookies after login" --scope branch --reference "supersedes:<decision-uuid>"
```

Each new option opts in. Plain `context` keeps the historical output, including its default limit of 30. Rank only the current checkout. Use `--session <uuid>` with ranking to include that checkout's matching session. Omit branch overrides, history, all-branch mode and offsets. `--file` may repeat. Replace the placeholder in the capture example with an existing decision ID from the same scope. This link affects the ranked view only.

Call `ctxflow_retrieve_context` with these optional fields, for example

```json
{
  "query": "rotate cookies",
  "files": ["src/auth.ts"],
  "maxTokens": 1024,
  "explain": true
}
```

| CLI            | MCP          | Limits                                                                   |
| -------------- | ------------ | ------------------------------------------------------------------------ |
| `--ranked`     | empty object | Default ranking without hints                                            |
| `--query`      | `query`      | 512 characters, a ranking signal                                         |
| `--file`       | `files`      | Up to eight permitted relative paths of up to 240 characters each        |
| `--category`   | `category`   | decision, constraint, task, issue, progress, file_change or handoff_note |
| `--limit`      | `limit`      | 1–50 groups, default 12                                                  |
| `--max-tokens` | `maxTokens`  | 128–8192, default 2048                                                   |
| `--explain`    | `explain`    | Include score, reasons and duplicate count                               |

MCP uses the configured identity, without project, session or branch arguments. Compare its structured content with CLI `--json`. Check `notice`, `entries`, `estimatedTokens`, `maxTokens` and `truncated`. Each entry includes ID, time, scope, source, verification, category, source reference and content. Inspect `also` for equivalent origins, `replaces` for an explicit link and `possibleConflict` for alternatives. `unresolvedReplacement` means a link could not be used. `omittedDuplicates` counts additional origins left out for space. With `abbreviated`, content is null. A bounded result cannot establish absence. See [selection policy](architecture.md#ranked-reads).

If a ranked entry is abbreviated, increase `--max-tokens` (MCP `maxTokens`) and retry. The separate `ctxflow_list_context` tool returns at most 900 characters of statement content and 300 of the source reference, with `truncated: true` if either field was shortened. Increasing the ranked budget does not change those limits.

For full stored statements, run ordinary `ctxflow context --json` in the same checkout. Match the record ID in `entries`. For older records, page through the results without ranking flags. For example, read 30 entries at a time and advance the offset by 30.

```bash
ctxflow context --json --limit 30 --offset 0
ctxflow context --json --limit 30 --offset 30
```

At detached HEAD, ordinary history defaults to shared entries. To inspect a session record from ranked retrieval or a session-bound MCP server, use `ctxflow context --json --session <uuid>` with that session’s ID. Keep `--session <uuid>` on every page as you advance `--offset`. On an attached branch, ordinary history can already include session entries from that branch.

## Capture, snapshots, handoffs, and resume

```sh
ctxflow capture decision "Use OAuth-only authentication" --source manual --scope project
ctxflow capture task "Implement session refresh" --task-state pending --reference ISSUE-42
ctxflow capture progress "Callback implemented" --branch master --source codex
ctxflow snapshot --json
ctxflow snapshot -b master
ctxflow handoff -b master --to codex
ctxflow resume
ctxflow resume -b master
ctxflow resume --handoff <handoff-id> --json
```

Capture supports `decision`, `task`, `constraint`, `progress`, `issue`, `file_change`, and `handoff_note`. Specify `--task-state completed` only when reporting a task as complete. Use `--scope project` for shared context and `--scope session` with an active session. Give capture a session UUID via `--session` or `CTXFLOW_SESSION_ID`. A branch override accepts a local ref and saves the observed checkout separately. A source reference is text. Identical captures with the same attribution reuse the stored entry.

`snapshot` returns `snapshot` and `context`. The snapshot stores stable evidence IDs and branch and event range metadata. `handoff` adds a persistent `handoff` with source session and optional target provider. `resume` returns the selected branch, freshness, current checkpoint, and the latest or exact requested handoff. An exact handoff retains its original snapshot. These views use up to 32 recent evidence entries and truncate long content and references in the response. `context` supports larger paginated reads.

Cross-branch handoffs include source and current branches and commits. A reachability check uses local Git objects. It can return `unknown` when objects or history are incomplete. A reachable commit does not verify reported working-tree changes. Linked worktrees share project UUIDs, and each capture records its own worktree. Explicit branch and handoff reads do not change the Git checkout.

## TypeScript capture example

Call the capture service with explicit input from a supported integration. It reads Git state again for each call so a branch switch affects future events.

```ts
import { BranchContext } from "@ctxflow/context-engine";
import { dataDirectory } from "@ctxflow/core";
import { openStorage } from "@ctxflow/storage";

const directory = dataDirectory();
const store = openStorage(directory);
try {
  const context = new BranchContext(store, directory);
  const session = context.startSession(process.cwd(), "codex");
  context.capture(process.cwd(), {
    sessionId: session.id,
    category: "decision",
    content: "Use the existing SQLite connection for this feature.",
  });
  context.endSession(process.cwd(), session.id);
} finally {
  store.close();
}
```

## Automatic capture

Use the opt-in [provider setup and test workflow](automatic-capture.md) to run project-local lifecycle hooks. The hook worker can run with both daemons stopped. Test the Windows or POSIX command from generated configuration and the real MCP server with `pnpm exec vitest run tests/phase3.test.ts`.

## Live synchronization

Run `pnpm exec vitest run tests/live.test.ts --maxWorkers=1` for real local IPC, durable cursor and gap replay, two configured hook subprocesses, MCP, worktree isolation, and conflict acknowledgement. The native IPC suite uses the same watch API against a real compiled daemon when `CTXFLOW_REQUIRE_NATIVE=1`. Run `node tests/bench-live.ts 8` after a build to collect local median and tail measurements. [Live verification and fallback](live-synchronization.md)

## MCP setup

Build the workspace and run `ctxflow init` from the target project. Use `ctxflow agent config claude-code` and `ctxflow agent config codex` to print the project entries, then merge them into the indicated files. The command only prints configuration. The absolute `--project` selects the workspace for reads and writes. An optional `--provider` labels the host and an explicit `--session <uuid>` binds an existing CtxFlow session.

```sh
node /absolute/path/to/ctxflow/packages/mcp-server/dist/bin.js --project /absolute/path/to/project
```

| Tool                       | Arguments                                                                                                | Result                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `ctxflow_status`           | None                                                                                                     | Project identity, registration, configuration and database status.          |
| `ctxflow_get_project`      | None                                                                                                     | Metadata for the registered project.                                        |
| `ctxflow_retrieve_context` | Optional `query`, `files`, `category`, `maxTokens`, `limit`, `explain`                                   | Ranked checkout evidence and estimated usage (unreleased).                  |
| `ctxflow_list_context`     | Optional `branch`, `category`, `sessionId`, `from`, `to`, `keyword`, `limit`, `offset`                   | Matching entries, capped at 900 characters of content and 300 of reference. |
| `ctxflow_get_snapshot`     | `snapshotId`                                                                                             | A persisted snapshot with evidence excerpts.                                |
| `ctxflow_capture_context`  | `category`, `content`, optional `scope`, `branch`, `source`, `sourceReference`, `sessionId`, `taskState` | A captured or existing entry.                                               |
| `ctxflow_create_snapshot`  | Optional `branch`                                                                                        | A persisted snapshot for the selection.                                     |
| `ctxflow_create_handoff`   | Optional `branch`, `targetProvider`, `sessionId`                                                         | A persistent handoff and its snapshot.                                      |
| `ctxflow_list_handoffs`    | Optional `branch`, `sessionId`, `limit`, `offset`                                                        | A page of handoff IDs and metadata.                                         |
| `ctxflow_get_handoff`      | `handoffId`                                                                                              | A handoff with evidence and reachability metadata.                          |
| `ctxflow_resume_context`   | Optional `branch` or `handoffId`                                                                         | Continuation context for the selection.                                     |

The server uses the stable v2 Model Context Protocol SDK. Its stdio entry point negotiates with v2 and older compatible clients. [Official SDK stdio documentation](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio)

For Claude Code, add a `ctxflow` entry under `mcpServers` in the project's `.mcp.json`:

```json
{
  "mcpServers": {
    "ctxflow": {
      "command": "node",
      "args": [
        "/absolute/path/to/ctxflow/packages/mcp-server/dist/bin.js",
        "--project",
        "/absolute/path/to/project",
        "--provider",
        "claude-code"
      ]
    }
  }
}
```

For Codex, use the project's `.codex/config.toml` and approve the project according to your host's trust settings:

```toml
[mcp_servers.ctxflow]
command = "node"
args = ["/absolute/path/to/ctxflow/packages/mcp-server/dist/bin.js", "--project", "/absolute/path/to/project", "--provider", "codex"]
```

Use an absolute path to Node if the host has a different PATH. If the CLI uses a custom `CTXFLOW_DATA_DIR`, pass the same value in the host's server environment. Restart or reload the host after configuring it. Project-level detection checks the shape of the named entry. Host-specific trust, command resolution, and user-level configuration are outside detection.
