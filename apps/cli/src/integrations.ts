import { randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";
import {
  initializeProject,
  projectStatus,
  removeContextEvidence,
  resolveProject,
  selectBranch,
} from "@ctxflow/context-engine";
import {
  type AgentAdapter,
  dataDirectory,
  id,
  isFsError,
  statIfPresent,
} from "@ctxflow/core";
import {
  databaseFile,
  type ManagedIntegration,
  openStorage,
} from "@ctxflow/storage";
import type { Command } from "commander";
import { adapters, findAdapter, providerChoices } from "./providers.js";

type JsonObject = Record<string, unknown>;
type FileState = { path: string; contents: string | null; mode: number };
type Edit = FileState & { next: string | null };
type Plan = {
  removing?: boolean;
  groups: Record<string, JsonObject>;
  hookExisted: boolean;
  mcpExisted: boolean;
  hookContainer: boolean;
  hookVersionAdded?: boolean;
  emptyGroups: string[];
  mcpContainer: boolean;
  mcp: JsonObject;
  ownsMcp: boolean;
  tomlBlock: string | null;
};
type Integration = {
  adapter: AgentAdapter;
  row: ManagedIntegration;
  edits: Edit[];
  conflicts: string[];
};
type Options = {
  yes?: boolean;
  json?: boolean;
  all?: boolean;
  limit?: string;
  offset?: string;
  branch?: string;
};

const safeDisplay = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}\p{Cf}]/gu, " ");

export function initializeAndDescribe() {
  const directory = dataDirectory();
  initializeProject(process.cwd(), directory);
  const project = resolveProject(process.cwd(), directory);
  const status = projectStatus(project, directory);
  console.log(`CtxFlow is ready for ${safeDisplay(project.name)}.`);
  console.log(`Path: ${safeDisplay(project.rootPath)}\nID: ${project.id}`);
  console.log(
    `Local SQLite ready (schema ${status.database.schemaVersion ?? "unknown"}). ${project.git ? `Git worktree registered · ${safeDisplay(status.project.branch ?? "detached or unborn branch")}` : "Non-Git directory registered."}`,
  );
  for (const adapter of adapters) {
    const info = adapter.inspect(project.workingPath);
    console.log(
      `${adapter.provider.displayName}: ${info.detected ? "detected" : "executable not detected"} · ${adapter.hook.layout ? "workspace integration preview" : "hooks and MCP supported"}`,
    );
  }
  console.log(
    "Next: ctxflow setup, or ctxflow connect --all, ctxflow capture enable, and ctxflow doctor.",
  );
  console.log(
    "For T3 Code project MCP settings, run ctxflow agent config t3code.",
  );
  return project;
}

function object(value: unknown): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an object in the agent configuration.");
  return value as JsonObject;
}

function optionalStat(file: string) {
  try {
    return lstatSync(file);
  } catch (error) {
    if (!isFsError(error, "ENOENT")) throw error;
  }
}

function readFile(path: string): FileState {
  // Provider paths are fixed and at most one directory below the canonical
  // worktree. Refuse links and non-regular config before reading or writing.
  const parent = optionalStat(dirname(path));
  if (parent && !parent.isDirectory())
    throw new Error(`Expected a real directory for ${dirname(path)}.`);
  const info = optionalStat(path);
  if (!info) return { path, contents: null, mode: 0o600 };
  if (!info.isFile() || info.size > 1024 * 1024)
    throw new Error(
      `Expected a regular configuration file under 1 MiB at ${path}.`,
    );
  return {
    path,
    contents: readFileSync(path, "utf8"),
    mode: info.mode & 0o777,
  };
}

function json(file: FileState) {
  try {
    return file.contents === null ? {} : object(JSON.parse(file.contents));
  } catch {
    throw new Error(`Invalid JSON configuration at ${file.path}.`);
  }
}

function jsonEdit(
  file: FileState,
  value: JsonObject,
  changed: boolean,
  originallyPresent: boolean,
): Edit {
  const next = !changed
    ? file.contents
    : Object.keys(value).length || originallyPresent
      ? JSON.stringify(value, null, 2) + "\n"
      : null;
  return { ...file, next };
}

function hookEdit(
  file: FileState,
  layout: AgentAdapter["hook"]["layout"],
  plan: Plan,
  install: boolean,
  conflicts: string[],
): Edit {
  const root = json(file);
  if (layout === "antigravity") {
    // Antigravity groups handlers by owner at the root. Preserve an edited
    // group and refuse to take over a group maintained outside CtxFlow.
    const expected = Object.fromEntries(
      Object.entries(plan.groups).map(([event, group]) => [event, group.hooks]),
    );
    if (install && root.ctxflow === undefined && containsHookWorker(root))
      throw new Error(
        `An existing Antigravity hook already references CtxFlow in ${file.path}.`,
      );
    if (
      root.ctxflow !== undefined &&
      !isDeepStrictEqual(root.ctxflow, expected)
    ) {
      if (install)
        throw new Error(
          `The ctxflow hook group has different settings in ${file.path}.`,
        );
      conflicts.push("ctxflow hook group was edited");
      return { ...file, next: file.contents };
    }
    const changed = install
      ? root.ctxflow === undefined
      : root.ctxflow !== undefined;
    if (install) root.ctxflow = expected;
    else delete root.ctxflow;
    return jsonEdit(file, root, changed, plan.hookExisted);
  }
  const hooks = root.hooks === undefined ? {} : object(root.hooks);
  let changed = false;
  for (const [event, group] of Object.entries(plan.groups)) {
    const groups = hooks[event] ?? [];
    if (!Array.isArray(groups))
      throw new Error(`Invalid hook groups for ${event} in ${file.path}.`);
    const expected = (group.hooks as unknown[])[0];
    if (layout === "cursor") {
      const matching = groups.findIndex((candidate) =>
        isDeepStrictEqual(candidate, expected),
      );
      if (install && matching === -1) {
        if (containsHookWorker(groups))
          throw new Error(
            `An existing Cursor ${event} hook already references CtxFlow in ${file.path}.`,
          );
        hooks[event] = [...groups, expected];
        changed = true;
      } else if (!install && matching !== -1) {
        const updated = groups.filter((_, index) => index !== matching);
        if (updated.length || plan.emptyGroups.includes(event))
          hooks[event] = updated;
        else delete hooks[event];
        changed = true;
      }
      continue;
    }
    // A matcher or command edited by the user belongs to them. Never
    // remove a whole group by matching just one command inside it.
    const matching = groups.findIndex((candidate) =>
      isDeepStrictEqual(candidate, group),
    );
    if (install && matching < 0) {
      if (containsHookWorker(groups))
        throw new Error(`Review the edited ${event} hook before reconnecting.`);
      hooks[event] = [...groups, group];
      changed = true;
    } else if (!install && matching >= 0) {
      const updated = groups.filter((_, index) => index !== matching);
      if (updated.length || plan.emptyGroups.includes(event))
        hooks[event] = updated;
      else delete hooks[event];
      changed = true;
    }
  }
  if (Object.keys(hooks).length || plan.hookContainer) root.hooks = hooks;
  else delete root.hooks;
  if (layout === "cursor") {
    if (install && root.version !== undefined && root.version !== 1)
      throw new Error(
        `Unsupported Cursor hook configuration version in ${file.path}.`,
      );
    if (install && root.version === undefined) {
      root.version = 1;
      changed = true;
    } else if (
      !install &&
      plan.hookVersionAdded &&
      root.version === 1 &&
      !conflicts.length &&
      !Object.keys(hooks).length
    ) {
      delete root.version;
      changed = true;
    }
  }
  return jsonEdit(file, root, changed, plan.hookExisted);
}

function mcpEdit(
  file: FileState,
  adapter: AgentAdapter,
  plan: Plan,
  install: boolean,
  conflicts: string[],
): Edit {
  if (!install && !plan.ownsMcp) return { ...file, next: file.contents };
  let existing: unknown;
  try {
    existing = adapter.mcpEntry(file.contents ?? (plan.tomlBlock ? "" : "{}"));
  } catch {
    throw new Error(`Invalid MCP configuration at ${file.path}.`);
  }
  if (
    install &&
    existing !== undefined &&
    !isDeepStrictEqual(existing, plan.mcp)
  )
    throw new Error(
      `The ctxflow MCP server already has different settings in ${file.path}.`,
    );
  if (install && !plan.ownsMcp) {
    if (existing === undefined)
      throw new Error(
        `The previously configured ctxflow MCP server is missing from ${file.path}. Disconnect and reconnect to install it.`,
      );
    return { ...file, next: file.contents };
  }
  if (!install && !isDeepStrictEqual(existing, plan.mcp)) {
    if (existing !== undefined) conflicts.push("ctxflow MCP server was edited");
    return { ...file, next: file.contents };
  }
  if (plan.tomlBlock) {
    const raw = file.contents ?? "";
    if (install) {
      if (existing !== undefined) return { ...file, next: file.contents };
      const next = raw + plan.tomlBlock;
      try {
        if (!isDeepStrictEqual(adapter.mcpEntry(next), plan.mcp))
          throw new Error("MCP configuration mismatch.");
      } catch {
        throw new Error(
          `The existing TOML structure in ${file.path} cannot accept the managed ctxflow server.`,
        );
      }
      return { ...file, next };
    }
    if (!raw.includes(plan.tomlBlock)) {
      conflicts.push("ctxflow MCP block was edited");
      return { ...file, next: file.contents };
    }
    const next = raw.replace(plan.tomlBlock, "");
    return { ...file, next: next || (plan.mcpExisted ? "" : null) };
  }
  const root = json(file);
  const servers = root.mcpServers === undefined ? {} : object(root.mcpServers);
  if (install) servers.ctxflow = plan.mcp;
  else delete servers.ctxflow;
  if (Object.keys(servers).length || plan.mcpContainer)
    root.mcpServers = servers;
  else delete root.mcpServers;
  return jsonEdit(
    file,
    root,
    install ? existing === undefined : true,
    plan.mcpExisted,
  );
}

function apply(previous: FileState, contents: string | null, mode: number) {
  const { path } = previous;
  if (contents === null) {
    verifyEdits([{ ...previous, next: contents }]);
    rmSync(path);
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.ctxflow-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, contents, { flag: "wx", mode });
    if (process.platform !== "win32") chmodSync(temporary, mode);
    verifyEdits([{ ...previous, next: contents }]);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function afterEdit(edit: Edit): Edit {
  return {
    ...edit,
    contents: edit.next,
    next: edit.contents,
    mode:
      edit.next === null
        ? 0o600
        : process.platform === "win32" && edit.contents === null
          ? 0o666
          : edit.mode,
  };
}

function verifyEdits(edits: Edit[]) {
  // Atomic replacement can bypass a file's read-only bit on Unix. Respect
  // that bit explicitly and recheck it after the user approves the preview.
  for (const edit of edits) {
    const current = readFile(edit.path);
    if (current.contents !== edit.contents || current.mode !== edit.mode)
      throw new Error(
        "Configuration changed after preview. Run the command again.",
      );
    if (edit.next !== edit.contents && (current.mode & 0o222) === 0)
      throw new Error(`Configuration is read-only at ${edit.path}.`);
  }
}

const hookScript = fileURLToPath(new URL("./hook.js", import.meta.url));
const serverScript = fileURLToPath(
  new URL("../../../packages/mcp-server/dist/bin.js", import.meta.url),
);

function containsHookWorker(value: unknown, depth = 0): boolean {
  if (typeof value === "string")
    return /[\\/]apps[\\/]cli[\\/]dist[\\/]hook\.js(?:$|['"\s])/i.test(value);
  return (
    !!value &&
    typeof value === "object" &&
    depth < 7 &&
    Object.values(value).some((part) => containsHookWorker(part, depth + 1))
  );
}

function planIntegration(
  adapter: AgentAdapter,
  workspace: string,
  projectId: string,
  directory: string,
  old: ManagedIntegration | undefined,
  install: boolean,
): Integration {
  const provider = adapter.provider.id;
  const installId = old?.id ?? randomUUID();
  const hookFile = readFile(join(workspace, ...adapter.hook.file));
  const config = adapter.mcpConfiguration({
    command: process.execPath,
    args: [serverScript, "--project", workspace, "--provider", provider],
    env: { CTXFLOW_DATA_DIR: directory },
  });
  const mcpFile = readFile(join(workspace, config.file));
  let plan: Plan;
  if (old) {
    plan = JSON.parse(old.plan) as Plan;
    if (install && plan.removing)
      throw new Error(
        `Finish ctxflow disconnect ${provider} before reconnecting.`,
      );
    if (
      install &&
      !isDeepStrictEqual(plan.mcp, adapter.mcpEntry(config.contents))
    )
      throw new Error(
        `The managed ${provider} configuration refers to a different installation. Run ctxflow disconnect ${provider}, then reconnect.`,
      );
  } else {
    const wantsToml = config.file.endsWith(".toml");
    const expected = object(adapter.mcpEntry(config.contents));
    let existing: unknown;
    try {
      existing = adapter.mcpEntry(mcpFile.contents ?? (wantsToml ? "" : "{}"));
    } catch {
      throw new Error(`Invalid MCP configuration at ${mcpFile.path}.`);
    }
    if (existing !== undefined && !isDeepStrictEqual(existing, expected))
      throw new Error(
        `The ctxflow MCP server already has different settings in ${mcpFile.path}.`,
      );
    const hookConfig = json(hookFile);
    const hookGroups =
      hookConfig.hooks === undefined ? {} : object(hookConfig.hooks);
    // Without the original ownership record, never delete or duplicate a hook
    // that already points to a CtxFlow worker.
    const stale = adapter.hook.layout
      ? containsHookWorker(hookConfig)
      : Object.values(hookGroups).some(
          (value) =>
            Array.isArray(value) &&
            value.some((group) => {
              if (!group || typeof group !== "object") return false;
              const hooks = Reflect.get(group, "hooks");
              return (
                Array.isArray(hooks) &&
                hooks.some(
                  (hook) =>
                    hook &&
                    typeof hook === "object" &&
                    [
                      Reflect.get(hook, "command"),
                      Reflect.get(hook, "commandWindows"),
                      Reflect.get(hook, "args"),
                    ]
                      .flat()
                      .some(
                        (part) =>
                          typeof part === "string" &&
                          /[\\/]apps[\\/]cli[\\/]dist[\\/]hook\.js(?:$|['"\s])/i.test(
                            part,
                          ),
                      ),
                )
              );
            }),
        );
    if (stale)
      throw new Error(
        `An existing ${provider} hook points to CtxFlow without a managed installation record. Review the old CtxFlow hook before reconnecting.`,
      );
    const groups = Object.fromEntries(
      Object.keys(adapter.hook.events).map((event) => [
        event,
        {
          ...(adapter.hook.events[event] === "tool.complete"
            ? { matcher: adapter.hook.toolMatcher }
            : {}),
          hooks: [
            adapter.hook.command(process.execPath, [
              hookScript,
              provider,
              workspace,
              directory,
              installId,
              event,
            ]),
          ],
        },
      ]),
    );
    plan = {
      groups,
      hookExisted: hookFile.contents !== null,
      mcpExisted: mcpFile.contents !== null,
      hookContainer: hookConfig.hooks !== undefined,
      hookVersionAdded:
        adapter.hook.layout === "cursor" && hookConfig.version === undefined,
      emptyGroups: Object.keys(hookGroups).filter(
        (event) =>
          Array.isArray(hookGroups[event]) &&
          (hookGroups[event] as unknown[]).length === 0,
      ),
      mcpContainer: !wantsToml && json(mcpFile).mcpServers !== undefined,
      mcp: expected,
      ownsMcp: existing === undefined,
      tomlBlock: wantsToml
        ? `\n# ctxflow-managed ${installId}\n${config.contents}\n# ctxflow-end ${installId}\n`
        : null,
    };
  }
  const conflicts: string[] = [];
  const edits = [
    hookEdit(hookFile, adapter.hook.layout, plan, install, conflicts),
    mcpEdit(mcpFile, adapter, plan, install, conflicts),
  ];
  // Missing commands are already removed on retry. Detect residual
  // workers even if moved to another event or duplicated by the host.
  const remaining = edits[0]?.next;
  if (
    !install &&
    remaining &&
    (remaining.includes(installId) || containsHookWorker(JSON.parse(remaining)))
  )
    conflicts.push("edited or duplicated hook remains");
  return {
    adapter,
    row: old ?? {
      id: installId,
      projectId,
      worktree: workspace,
      provider,
      plan: JSON.stringify(plan),
      ready: 0,
    },
    edits,
    conflicts,
  };
}

export function control() {
  const directory = dataDirectory();
  if (!statIfPresent(databaseFile(directory)))
    throw new Error("Run ctxflow init in this project first.");
  const store = openStorage(directory);
  try {
    const project = resolveProject(process.cwd(), directory, store);
    if (!store.projects.get(project.id))
      throw new Error("Run ctxflow init in this project first.");
    return { directory, store, project };
  } catch (error) {
    store.close();
    throw error;
  }
}

async function confirmed(
  yes: boolean | undefined,
  message = "Apply these changes? [y/N] ",
) {
  if (yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(
      "No changes applied. Run again with --yes to confirm this preview.",
    );
    return false;
  }
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return /^(?:y|yes)$/i.test((await prompt.question(message)).trim());
  } finally {
    prompt.close();
  }
}

async function changeIntegrations(
  provider: string | undefined,
  options: Options,
  install: boolean,
) {
  if (!!options.all === !!provider)
    throw new Error("Choose an agent or --all.");
  const selected = options.all
    ? adapters
    : provider
      ? [findAdapter(provider)]
      : [];
  if (!selected.length || selected.some((adapter) => !adapter))
    throw new Error(`Choose ${providerChoices}.`);
  const { directory, store, project } = control();
  try {
    if (
      install &&
      (!statIfPresent(hookScript)?.isFile() ||
        !statIfPresent(serverScript)?.isFile())
    )
      throw new Error(
        "Build CtxFlow with pnpm build before connecting an agent.",
      );
    const recorded = store.hooks.installations(project.id, project.workingPath);
    const plans = selected.flatMap((adapter) => {
      if (!adapter) return [];
      const old = recorded.find((row) => row.provider === adapter.provider.id);
      const host = adapter.inspect(project.workingPath);
      console.log(`${adapter.provider.displayName}: ${JSON.stringify(host)}`);
      if (!install && !old) {
        console.log("No CtxFlow-managed configuration in this worktree.");
        return [];
      }
      const plan = planIntegration(
        adapter,
        project.workingPath,
        project.id,
        directory,
        old,
        install,
      );
      for (const [index, edit] of plan.edits.entries()) {
        const description =
          index === 0
            ? Object.keys(adapter.hook.events).join(", ")
            : "ctxflow MCP server";
        console.log(
          `  ${edit.contents === edit.next ? "Keep" : install ? "Add managed entries to" : "Remove managed entries from"} ${edit.path} (${description})`,
        );
      }
      for (const conflict of plan.conflicts)
        console.log(`  Preserved: ${conflict}`);
      if (install && adapter.provider.id === "codex")
        console.log("  Review the project and its hooks in Codex with /hooks.");
      if (install && adapter.provider.id === "claude-code")
        console.log(
          "  Review workspace trust and the project MCP server in Claude Code.",
        );
      if (install && adapter.hook.layout)
        console.log(
          "  Review workspace trust, hooks, and the ctxflow MCP server in the host.",
        );
      return [plan];
    });
    const changes = plans
      .flatMap((plan) => plan.edits)
      .filter((edit) => edit.next !== edit.contents);
    if (
      !plans.length ||
      (install && !changes.length && plans.every((plan) => plan.row.ready))
    )
      return true;
    if (!(await confirmed(options.yes))) return false;
    const edits = plans.flatMap((plan) => plan.edits);
    verifyEdits(edits);
    // Commit a disabled record before touching provider files. A process
    // exit cannot roll it back along with the subsequent file transaction.
    store.transaction((tx) => {
      for (const { row } of plans) {
        const current = tx.hooks
          .installations(project.id, project.workingPath)
          .find((item) => item.provider === row.provider);
        const previous = recorded.find(
          (item) => item.provider === row.provider,
        );
        if (!isDeepStrictEqual(current, previous))
          throw new Error(
            "Integration changed after preview. Run the command again.",
          );
        if (!current) tx.hooks.addInstallation(row);
        else {
          if (!install)
            row.plan = JSON.stringify({
              ...JSON.parse(row.plan),
              removing: true,
            });
          row.ready = 0;
          tx.hooks.pendingInstallation(row);
        }
      }
    });
    store.transaction((tx) => {
      const written: Edit[] = [];
      for (const { row } of plans) {
        if (!isDeepStrictEqual(tx.hooks.installation(row.id), row))
          throw new Error(
            "Integration changed after preview. Run the command again.",
          );
      }
      verifyEdits(edits);
      try {
        for (const edit of changes) {
          apply(edit, edit.next, edit.mode);
          written.push(edit);
        }
        verifyEdits(edits.map(afterEdit));
        for (const plan of plans) {
          if (install) tx.hooks.readyInstallation(plan.row.id);
          else if (!plan.conflicts.length)
            tx.hooks.removeInstallation(plan.row.id);
        }
      } catch {
        let unresolved = false;
        for (const edit of written.reverse()) {
          // Only undo bytes and permissions we still own.
          try {
            apply(afterEdit(edit), edit.contents, edit.mode);
          } catch {
            unresolved = true;
          }
        }
        throw new Error(
          unresolved
            ? "Incomplete rollback. Review external changes and pending integrations before retrying."
            : "Could not finish updating agent configuration. Review pending integrations and retry.",
        );
      }
    });
    const partial = plans.filter((plan) => plan.conflicts.length);
    if (partial.length)
      throw new Error(
        `Partial cleanup for ${partial.map((plan) => plan.row.provider).join(", ")}. Managed hooks disabled. Review the preserved entries, remove or restore them manually, then retry disconnect.`,
      );
    console.log(
      install
        ? "Agent configuration installed. Use ctxflow capture enable to opt in."
        : "Integration disconnected from this worktree.",
    );
    return true;
  } finally {
    store.close();
  }
}

export function captureSetting(action: string, jsonOutput?: boolean) {
  const { store, project } = control();
  try {
    const settings = store.transaction((tx) => {
      const settings = tx.hooks.settings(project.id);
      if (action === "enable" || action === "disable") {
        settings.enabled = action === "enable";
        tx.hooks.setSettings(project.id, settings);
      }
      return settings;
    });
    if (jsonOutput) console.log(JSON.stringify(settings));
    else
      console.log(
        `Automatic capture ${settings.enabled ? "enabled" : "disabled"} for ${project.name}. Startup budget: ${settings.maxTokens} approximate tokens.`,
      );
  } finally {
    store.close();
  }
}

function page(options: Options) {
  const limit = Number(options.limit ?? 50);
  const offset = Number(options.offset ?? 0);
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error("Use a limit of 1 through 200 and a nonnegative offset.");
  return { limit, offset };
}

export function integrationState({
  directory,
  store,
  project,
}: ReturnType<typeof control>) {
  const recorded = store.hooks.installations(project.id, project.workingPath);
  return {
    projectId: project.id,
    worktree: project.workingPath,
    ...store.hooks.settings(project.id),
    manualMcp: ["t3code"],
    providers: adapters.map((adapter) => {
      const row = recorded.find(
        (item) => item.provider === adapter.provider.id,
      );
      const removing =
        !!row && !row.ready && !!(JSON.parse(row.plan) as Plan).removing;
      let status = row ? (row.ready ? "connected" : "pending") : "disconnected";
      if (row?.ready) {
        try {
          const check = planIntegration(
            adapter,
            project.workingPath,
            project.id,
            directory,
            row,
            true,
          );
          if (
            check.conflicts.length ||
            check.edits.some((edit) => edit.next !== edit.contents)
          )
            status = "changed";
        } catch {
          status = "changed";
        }
      }
      const host = adapter.inspect(project.workingPath);
      return {
        provider: adapter.provider.id,
        ...(adapter.hook.layout ? { providerVerification: "preview" } : {}),
        // The persisted status describes managed files. An MCP round trip
        // through the provider is outside the scope of these local checks.
        status,
        ...(removing
          ? { cause: "cleanup_pending" }
          : status === "pending"
            ? { cause: "install_pending" }
            : status === "changed"
              ? { cause: "configuration_changed" }
              : {}),
        verificationLevel:
          status === "connected" && host.configuration === "configured" ? 1 : 0,
        hostConnection: "unverified" as const,
        automaticRefresh: automaticRefreshSupport(adapter),
        approval: row?.ready ? "review-in-provider" : "unconfigured",
        host,
        events: Object.keys(adapter.hook.events),
      };
    }),
  };
}

export function automaticRefreshSupport(adapter: AgentAdapter) {
  if (adapter.provider.capabilities.liveSync) return "supported";
  // Antigravity can format a PreInvocation refresh response. The actual
  // host's consumption of that response still needs verification.
  return adapter.hook.layout === "antigravity" ? "preview" : "unavailable";
}

function configurationSummary(
  row: ReturnType<typeof integrationState>["providers"][number],
) {
  const hooks = row.status === "connected" ? "configured" : row.status;
  return `hooks ${hooks}${row.cause === "cleanup_pending" ? " (partial cleanup, retry disconnect)" : ""} | MCP configuration ${row.host.configuration} | host connection ${row.hostConnection} | automatic refresh ${row.automaticRefresh}`;
}

export function registerIntegrationCommands(program: Command) {
  program
    .command("setup")
    .description("Set up this project and connect selected coding agents")
    .option("--agent <provider>", `Select ${providerChoices}`)
    .option("--all", "Select all supported providers")
    .option(
      "--yes",
      "Approve the configuration preview for the selected providers",
    )
    .option("--capture", "Explicitly enable automatic capture after setup")
    .action(
      async (options: Options & { agent?: string; capture?: boolean }) => {
        if (
          (options.agent && !findAdapter(options.agent)) ||
          (options.agent && options.all)
        )
          throw new Error(
            `Choose --agent with one of ${providerChoices}, or --all.`,
          );
        const interactive =
          process.stdin.isTTY && process.stdout.isTTY && !options.yes;
        if (
          (options.yes || options.capture) &&
          !options.agent &&
          !options.all &&
          !interactive
        )
          throw new Error(
            "Select a provider with --agent or --all before approving setup.",
          );
        console.log(
          "CtxFlow restores saved project context across coding agents.",
        );
        console.log(
          "SQLite stores context locally. Capture is opt-in and records filtered activity and explicitly submitted evidence.",
        );
        const project = initializeAndDescribe();
        let choice = options.all ? "all" : options.agent;
        if (!choice && interactive) {
          const prompt = createInterface({
            input: process.stdin,
            output: process.stdout,
          });
          try {
            choice = (
              await prompt.question(
                `Connect ${providerChoices}, or all [skip]? `,
              )
            )
              .trim()
              .toLowerCase();
          } finally {
            prompt.close();
          }
          if (choice && choice !== "all" && !findAdapter(choice))
            throw new Error(`Choose ${providerChoices}, or all.`);
        }
        if (!choice) {
          console.log(
            "Project ready. Run ctxflow setup --agent <provider> or ctxflow setup --all to preview configuration.",
          );
          return;
        }
        const applied = await changeIntegrations(
          choice === "all" ? undefined : choice,
          { all: choice === "all", yes: options.yes === true },
          true,
        );
        if (!applied) return;
        const context = control();
        let ready: boolean;
        try {
          const selected = integrationState(context).providers.filter(
            (row) => choice === "all" || row.provider === choice,
          );
          ready = selected.every((row) => row.verificationLevel === 1);
          for (const row of selected)
            console.log(
              `${row.provider}: ${configurationSummary(row)}. Review approval in the agent.`,
            );
        } finally {
          context.store.close();
        }
        if (!ready)
          throw new Error(
            "Review the preserved provider configuration, then run ctxflow integrations.",
          );
        if (
          options.capture ||
          (interactive &&
            (await confirmed(
              undefined,
              "Enable automatic capture for this project? [y/N] ",
            )))
        )
          captureSetting("enable");
        console.log(
          `Setup complete for ${safeDisplay(project.name)}. Run ctxflow doctor and open a fresh agent session after approving hooks.`,
        );
      },
    );
  for (const action of ["connect", "disconnect"]) {
    program
      .command(`${action} [provider]`)
      .option("--all", "Apply to all supported providers")
      .option("--yes", "Approve the displayed project configuration changes")
      .description(
        `${action === "connect" ? "Install" : "Remove"} managed project hooks and MCP configuration`,
      )
      .action(async (provider: string | undefined, options: Options) => {
        await changeIntegrations(provider, options, action === "connect");
      });
  }

  program
    .command("integrations")
    .description("Show project integration and capture status")
    .option("--json", "Print JSON")
    .action((options: Options) => {
      const { directory, store, project } = control();
      try {
        const result = integrationState({ directory, store, project });
        if (options.json) console.log(JSON.stringify(result));
        else {
          console.log(
            `Automatic capture ${result.enabled ? "enabled" : "disabled"} | Startup budget ${result.maxTokens}`,
          );
          for (const provider of result.providers)
            console.log(
              `${provider.provider}: ${configurationSummary(provider)} | approval ${provider.approval}`,
            );
          console.log(
            "t3code: project MCP managed in T3 Code | host connection unverified",
          );
        }
      } finally {
        store.close();
      }
    });

  program
    .command("config")
    .description("Manage CtxFlow project settings")
    .command("set <key> <value>")
    .action((key: string, value: string) => {
      const maxTokens = Number(value);
      if (
        key !== "context.maxTokens" ||
        !/^\d+$/.test(value) ||
        maxTokens < 256 ||
        maxTokens > 4000
      )
        throw new Error(
          "Use context.maxTokens with an integer from 256 to 4000.",
        );
      const { store, project } = control();
      try {
        store.transaction((tx) =>
          tx.hooks.setSettings(project.id, {
            ...tx.hooks.settings(project.id),
            maxTokens,
          }),
        );
      } finally {
        store.close();
      }
      console.log(`Startup budget set to ${maxTokens} approximate tokens.`);
    });

  for (const name of ["records", "checkpoints"]) {
    program
      .command(name)
      .description(
        name === "records"
          ? "Inspect normalized automatic hook receipts"
          : "Inspect retained branch checkpoints",
      )
      .option("--limit <count>")
      .option("--offset <count>")
      .option("--branch <branch>")
      .option("--json", "Print JSON")
      .action((options: Options) => {
        const { limit, offset } = page(options);
        const { store, project } = control();
        try {
          const branch =
            name === "checkpoints" || options.branch
              ? selectBranch(project, store, options.branch)
              : null;
          const records =
            name === "records"
              ? store.hooks.records(project.id, limit, offset, branch?.id)
              : branch
                ? store.hooks.checkpoints(project.id, branch.id, limit, offset)
                : [];
          if (!records.length && !options.json)
            console.log(
              name === "records"
                ? "No matching capture records. Check ctxflow integrations and open an approved agent session."
                : "No matching checkpoints. A checkpoint requires activity on a tracked Git branch.",
            );
          else
            console.log(
              JSON.stringify(records, null, options.json ? undefined : 2),
            );
        } finally {
          store.close();
        }
      });
  }

  program
    .command("forget <entry-id>")
    .description(
      "Remove an entry from current context and historical evidence views",
    )
    .option("--yes", "Approve removal")
    .action(async (input: string, options: Options) => {
      const entryId = id.parse(input);
      const { store, project } = control();
      try {
        if (!store.entries.get(project.id, entryId))
          throw new Error(
            "No visible context entry with that ID in this project.",
          );
        console.log(
          `Remove evidence ${entryId} from this project. Snapshots, checkpoints and event history retain references. Existing exports and backups can still contain the text.`,
        );
        if (!(await confirmed(options.yes))) return;
        if (!removeContextEvidence(store, project.id, entryId))
          throw new Error("The record was already removed.");
        console.log("Context evidence removed.");
      } finally {
        store.close();
      }
    });
}
