import { accessSync, constants, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import {
  liveSessionList,
  projectStatus,
  resolveProject,
} from "@ctxflow/context-engine";
import {
  dataDirectory,
  ensurePrivateDirectory,
  supportedNode,
} from "@ctxflow/core";
import {
  checkIpc,
  daemonHealth,
  nativeHealth,
  packagedNativeBinary,
} from "@ctxflow/daemon";
import { openStorage, verifySqlite } from "@ctxflow/storage";
import { automaticRefreshSupport, integrationState } from "./integrations.js";
import { adapters } from "./providers.js";

function succeeds(action: () => unknown) {
  try {
    action();
    return true;
  } catch {
    return false;
  }
}

const advice = {
  missing: "Check the data directory. Run ctxflow init for a new project.",
  migration_needed: "Validate a backup before running ctxflow init to migrate.",
  schema_newer: "Use a compatible newer CLI. Do not reset the database.",
  busy: "Wait for other writers to finish and retry.",
  access_denied:
    "Check ownership and private read/write permissions on the data directory, database and SQLite sidecars.",
  integrity_failure:
    "Preserve the database and validate a known-good backup in a separate directory.",
  addon_unavailable:
    "Reinstall the package for this Node version and architecture.",
  unavailable: "Check the effective data directory and validate a backup.",
};

export async function diagnosticReport(version: string) {
  // Only construct public report fields here. Never serialize a storage row,
  // provider configuration, process environment, or caught exception.
  const common = {
    formatVersion: 1,
    cliVersion: version,
    nodeVersion: process.versions.node,
    platform: process.platform,
    architecture: process.arch,
    nodeSupported: supportedNode(),
    sqliteDriver: succeeds(verifySqlite),
  };
  let directory: string;
  try {
    directory = dataDirectory();
  } catch {
    return {
      ...common,
      ok: false,
      dataDirectory: "invalid",
      issues: [
        {
          code: "invalid_directory",
          action: "Set an absolute CTXFLOW_DATA_DIR.",
        },
      ],
    };
  }
  const privateDirectory = succeeds(() => {
    ensurePrivateDirectory(directory);
    accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK);
    // Windows access checks can succeed despite a deny ACL. Only remove
    // the specific empty child we created. Either operation can fail.
    const child = mkdtempSync(join(directory, ".ctxflow-doctor-"));
    rmdirSync(child);
  });
  const ipc =
    privateDirectory &&
    (await checkIpc(directory).then(
      () => true,
      () => false,
    ));
  const native = await nativeHealth(directory).catch(() => undefined);
  const node = native ? undefined : await daemonHealth(directory);
  let binary = "absent";
  try {
    if (packagedNativeBinary()) binary = "verified";
  } catch {
    binary = "invalid";
  }
  const base = {
    ...common,
    dataDirectory: privateDirectory ? "accessible" : "unavailable",
    localIpc: ipc ? "reachable" : "unavailable",
    packagedNative: binary,
    defaultRuntime:
      binary === "verified" ? "rust" : binary === "absent" ? "node" : "blocked",
    runningRuntime: native ? "rust" : node ? "node" : "offline",
  };
  try {
    const project = resolveProject(process.cwd(), directory);
    const status = projectStatus(project, directory);
    let automation: ReturnType<typeof integrationState> | undefined;
    let replay:
      | {
          paused: boolean;
          sequence: number;
          retentionFloor: number;
          observedSessions: number;
          pending: number;
        }
      | undefined;
    if (status.registered && status.database.state === "healthy") {
      const context = {
        store: openStorage(directory, "read"),
        project,
        directory,
      };
      try {
        automation = integrationState(context);
        const sessions = liveSessionList(context.store, project.id);
        replay = {
          paused: context.store.live.settings(project.id).paused,
          sequence: context.store.live.position(project.id),
          retentionFloor: context.store.live.floor(project.id),
          observedSessions: sessions.length,
          pending: sessions
            .filter(
              (session) =>
                session.state === "active" || session.state === "idle",
            )
            .reduce((total, session) => total + session.pending, 0),
        };
      } finally {
        context.store.close();
      }
    }
    const providers = adapters.map((adapter) => {
      const configured = automation?.providers.find(
        (row) => row.provider === adapter.provider.id,
      );
      const host = configured?.host ?? adapter.inspect(project.workingPath);
      return {
        provider: adapter.provider.id,
        detected: host.detected,
        ...(adapter.hook.layout ? { providerVerification: "preview" } : {}),
        mcp: host.configuration,
        managedHooks: configured?.status ?? "unconfigured",
        cause: configured?.cause ?? null,
        verificationLevel: configured?.verificationLevel ?? 0,
        hostConnection: "unverified",
        automaticRefresh: automaticRefreshSupport(adapter),
        approval: configured?.approval ?? "unconfigured",
      };
    });
    // Only fixed text and internal provider names may enter shared reports.
    const issues: { code: string; action: string }[] = [];
    function fail(code: string, action: string) {
      issues.push({ code, action });
    }
    if (!common.nodeSupported)
      fail("node_unsupported", "Use Node 24.14+ in 24.x or Node 26.");
    if (!common.sqliteDriver)
      fail("addon_unavailable", advice.addon_unavailable);
    if (!privateDirectory) fail("directory_unavailable", advice.access_denied);
    else if (!ipc)
      fail(
        "ipc_unavailable",
        "Check private socket or named pipe permissions.",
      );
    if (status.configuration !== "valid")
      fail(
        "project_configuration",
        status.configuration === "invalid"
          ? "Review .ctxflow/project.json and permissions."
          : "Run ctxflow init in the intended checkout.",
      );
    if (status.database.cause && common.sqliteDriver)
      fail(status.database.cause, advice[status.database.cause]);
    else if (!status.registered && status.database.state === "healthy")
      fail("unregistered", "Run ctxflow init to register the project.");
    if (binary === "invalid")
      fail("native_invalid", "Reinstall a verified package for this platform.");
    for (const row of providers) {
      if (row.cause || row.mcp === "invalid")
        fail(
          row.cause ?? "mcp_invalid",
          row.cause === "cleanup_pending"
            ? `Review preserved entries and retry ctxflow disconnect ${row.provider}.`
            : row.cause === "install_pending"
              ? `Review configuration and retry ctxflow connect ${row.provider}.`
              : `Review ${row.provider} settings, then run ctxflow disconnect ${row.provider} and ctxflow connect ${row.provider}.`,
        );
    }
    return {
      ...base,
      issues,
      ok: issues.length === 0,
      project: {
        registered: status.registered,
        configuration: status.configuration,
        git: project.git
          ? project.git.linked
            ? "linked-worktree"
            : "checkout"
          : "absent",
        branch: project.git
          ? project.git.headRef
            ? "attached"
            : "detached"
          : "absent",
      },
      database: {
        state: status.database.state,
        cause: common.sqliteDriver
          ? (status.database.cause ?? null)
          : "addon_unavailable",
        schemaVersion: status.database.schemaVersion ?? null,
      },
      capture: automation?.enabled ?? null,
      replay: replay ?? null,
      manualMcp: ["t3code"],
      providers,
    };
  } catch {
    return {
      ...base,
      ok: false,
      project: { configuration: "unavailable" },
      issues: [
        {
          code: "inspection_failed",
          action: "Check project registration and permissions.",
        },
      ],
    };
  }
}

export function printDoctor(
  result: Awaited<ReturnType<typeof diagnosticReport>>,
) {
  console.log(`[INFO] CtxFlow — ${result.cliVersion}`);
  const check = (name: string, ok: boolean, detail: string) =>
    console.log(`[${ok ? "OK" : "FAIL"}] ${name} — ${detail}`);
  check("Node.js", result.nodeSupported, result.nodeVersion);
  check(
    "SQLite",
    result.sqliteDriver,
    result.sqliteDriver ? "driver available" : "driver unavailable",
  );
  check(
    "Data directory permissions",
    result.dataDirectory === "accessible",
    result.dataDirectory,
  );
  if ("localIpc" in result) {
    check("Local IPC", result.localIpc === "reachable", result.localIpc);
    check(
      "Project configuration",
      result.project.configuration === "valid",
      result.project.configuration,
    );
    check(
      "Native binary",
      result.packagedNative !== "invalid",
      result.packagedNative,
    );
    console.log(
      `[INFO] Daemon — ${result.runningRuntime === "rust" ? "Rust" : result.runningRuntime === "node" ? "Node compatibility" : "offline"}. `,
    );
  }
  if ("database" in result && result.database) {
    check(
      "Database and schema",
      result.database.state === "healthy",
      result.database.schemaVersion
        ? `Schema ${result.database.schemaVersion}`
        : result.database.state,
    );
    check(
      "Project registration",
      result.project.registered,
      String(result.project.registered),
    );
    console.log(
      `[INFO] Git — ${result.project.git} · ${result.project.branch}`,
    );
    if (result.replay)
      console.log(
        `Capture: ${result.capture ? "enabled" : "disabled"} | Refresh: ${result.replay.paused ? "paused" : "available"} | Pending: ${result.replay.pending}`,
      );
    for (const item of result.providers)
      console.log(
        `[INFO] ${item.provider} — ${item.detected ? "detected" : "optional executable not detected"}, hooks ${item.managedHooks}, MCP configuration ${item.mcp}, host connection unverified.`,
      );
    console.log(
      "[INFO] Hook approval — review in each provider. Use CTXFLOW_HOOK_PROFILE=1 for timing-only hook diagnostics.",
    );
  }
  for (const issue of result.issues)
    console.log(`[FAIL] ${issue.code} — ${issue.action}`);
}
