import { accessSync, constants } from "node:fs";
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
import { verifySqlite } from "@ctxflow/storage";
import {
  automaticRefreshSupport,
  control,
  integrationState,
} from "./integrations.js";
import { adapters } from "./providers.js";

function succeeds(action: () => unknown) {
  try {
    action();
    return true;
  } catch {
    return false;
  }
}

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
    return { ...common, ok: false, dataDirectory: "invalid" };
  }
  const privateDirectory = succeeds(() => {
    ensurePrivateDirectory(directory);
    accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK);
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
      const context = control();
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
        verificationLevel: configured?.verificationLevel ?? 0,
        hostConnection: "unverified",
        automaticRefresh: automaticRefreshSupport(adapter),
        approval: configured?.approval ?? "unconfigured",
      };
    });
    const ok =
      common.nodeSupported &&
      common.sqliteDriver &&
      privateDirectory &&
      ipc &&
      status.registered &&
      status.configuration === "valid" &&
      status.database.state === "healthy" &&
      binary !== "invalid" &&
      providers.every(
        (row) => row.mcp !== "invalid" && row.managedHooks !== "changed",
      );
    return {
      ...base,
      ok,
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
        schemaVersion: status.database.schemaVersion ?? null,
      },
      capture: automation?.enabled ?? null,
      replay: replay ?? null,
      manualMcp: ["t3code"],
      providers,
    };
  } catch {
    return { ...base, ok: false, project: { configuration: "unavailable" } };
  }
}
