import { accessSync, constants, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
  liveSessionList,
  type ProjectLocation,
  projectStatus,
  resolveProject,
  withProjectStorage,
} from "@ctxflow/context-engine";
import {
  dataDirectory,
  ensurePrivateDirectory,
  statIfPresent,
  supportedNode,
} from "@ctxflow/core";
import {
  checkIpc,
  daemonHealth,
  nativeBinary,
  nativeHealth,
  nativeRequest,
  packagedNativeBinary,
  runNative,
  startDaemon,
  stopDaemon,
} from "@ctxflow/daemon";
import { verifySqlite } from "@ctxflow/storage";
import { Command, CommanderError, Option } from "commander";
import { registerContextCommands } from "./context.js";
import { diagnosticReport } from "./diagnostics.js";
import {
  initializeAndDescribe,
  registerIntegrationCommands,
} from "./integrations.js";
import { registerLiveCommands } from "./live.js";
import { adapters, findAdapter, providerChoices } from "./providers.js";
import { registerWorkflowCommands } from "./workflow.js";

const safeLine = (value: string) =>
  stripVTControlCharacters(value).replace(/[\p{Cc}]/gu, " ");

function automationDiagnostics(project: ProjectLocation, directory: string) {
  try {
    return withProjectStorage(directory, (store) => {
      if (!store.projects.get(project.id)) return;
      const sessions = liveSessionList(store, project.id);
      return {
        capture: store.hooks.settings(project.id).enabled,
        integrations: store.hooks.installations(
          project.id,
          project.workingPath,
        ),
        paused: store.live.settings(project.id).paused,
        pending: sessions
          .filter((s) => s.state === "active" || s.state === "idle")
          .reduce((total, s) => total + s.pending, 0),
        lastActivity: sessions[0]?.seenAt ?? null,
      };
    });
  } catch {
    return undefined;
  }
}

function printAutomation(project: ProjectLocation, directory: string) {
  const state = automationDiagnostics(project, directory);
  if (state)
    console.log(
      `Capture: ${state.capture ? "enabled" : "disabled"} | Refresh: ${state.paused ? "paused" : "available"} | Pending: ${state.pending} | Last activity: ${state.lastActivity ?? "none"}`,
    );
  try {
    const packaged = packagedNativeBinary();
    const binary = packaged ?? nativeBinary();
    console.log(
      `Native binary: available at ${safeLine(binary)} (${packaged ? "default" : "opt-in build"})`,
    );
  } catch (error) {
    console.log(
      `Native binary: ${error instanceof Error ? safeLine(error.message) : "unavailable"}`,
    );
  }
  return state;
}

export function createCli(version: string): Command {
  const program = new Command()
    .name("ctxflow")
    .description("Your context. Every agent.")
    .version(version);
  registerContextCommands(program);
  registerWorkflowCommands(program);
  registerIntegrationCommands(program);
  registerLiveCommands(program);
  program
    .command("agent")
    .description("Configure a supported MCP host")
    .command("config <provider>")
    .description("Print project MCP configuration, including for T3 Code")
    .option("--json", "Print the filename and contents as JSON")
    .action((provider: string, options: { json?: boolean }) => {
      const adapter = findAdapter(provider);
      if (!adapter && provider !== "t3code")
        throw new Error(`Choose ${providerChoices}, or t3code.`);
      const directory = dataDirectory();
      const project = resolveProject(process.cwd(), directory);
      if (!projectStatus(project, directory).registered)
        throw new Error("Run ctxflow init in this project first.");
      const server = fileURLToPath(
        new URL("../../../packages/mcp-server/dist/bin.js", import.meta.url),
      );
      if (!statIfPresent(server)?.isFile())
        throw new Error("Build the MCP server with pnpm build.");
      const launch = {
        command: process.execPath,
        args: [
          server,
          "--project",
          project.workingPath,
          "--provider",
          provider,
        ],
        env: { CTXFLOW_DATA_DIR: directory },
      };
      const configuration = adapter?.mcpConfiguration(launch) ?? {
        file: "T3 Code project MCP settings",
        contents: JSON.stringify({ mcpServers: { ctxflow: launch } }, null, 2),
      };
      if (options.json) console.log(JSON.stringify(configuration));
      else {
        console.log(
          `Merge this configuration into ${configuration.file} for the current project.`,
        );
        console.log(configuration.contents);
      }
    });
  const daemonCommand = program
    .command("daemon")
    .description("Manage the local daemon");
  daemonCommand
    .command("start")
    .description("Run the local daemon in the foreground")
    .option("--native", "Require the Rust daemon")
    .addOption(
      new Option("--node", "Use the Node compatibility daemon").conflicts([
        "native",
        "watchWorktree",
      ]),
    )
    .option(
      "--watch-worktree <path>",
      "Observe HEAD changes in a registered worktree",
    )
    .action(
      async ({
        native,
        node,
        watchWorktree,
      }: {
        native?: boolean;
        node?: boolean;
        watchWorktree?: string;
      }) => {
        const directory = dataDirectory();
        if (native || watchWorktree) return runNative(directory, watchWorktree);
        // Automatic selection is limited to the verified platform package.
        // Source checkouts and Node-only archives keep the compatibility path.
        const packaged = node ? undefined : packagedNativeBinary();
        if (packaged) return runNative(directory, undefined, packaged);
        const daemon = await startDaemon(directory);
        const stop = () => {
          void daemon.stop().catch(() => {
            process.exitCode = 1;
          });
        };
        process.once("SIGINT", stop);
        process.once("SIGTERM", stop);
        try {
          console.log("CtxFlow Node compatibility daemon is listening.");
          await daemon.closed;
        } finally {
          process.off("SIGINT", stop);
          process.off("SIGTERM", stop);
        }
      },
    );
  daemonCommand
    .command("stop")
    .description("Shut down the local daemon")
    .option("--native", "Stop the Rust daemon")
    .addOption(
      new Option("--node", "Stop the Node compatibility daemon").conflicts(
        "native",
      ),
    )
    .action(async ({ native, node }: { native?: boolean; node?: boolean }) => {
      const directory = dataDirectory();
      const runningNative =
        !node &&
        (native || (await nativeHealth(directory).catch(() => undefined)));
      if (runningNative) await nativeRequest(directory, { method: "shutdown" });
      else await stopDaemon(directory);
    });
  program
    .command("init")
    .description("Initialize CtxFlow for the current project")
    .action(() => {
      initializeAndDescribe();
    });

  program
    .command("status")
    .description("Show the local project and integrations")
    .option("--json", "Print local project status as JSON")
    .action(async ({ json }: { json?: boolean }) => {
      const project = resolveProject(process.cwd(), dataDirectory());
      const status = projectStatus(project, dataDirectory());
      const native = await nativeHealth(status.dataDirectory).catch(
        () => undefined,
      );
      const daemon = native ?? (await daemonHealth(status.dataDirectory));
      if (json) {
        const automation = automationDiagnostics(project, status.dataDirectory);
        console.log(
          JSON.stringify({
            project: status.project,
            registered: status.registered,
            configuration: status.configuration,
            database: { ...status.database, directory: status.dataDirectory },
            runtime: native ? "rust" : daemon ? "node" : "offline",
            capture: automation?.capture ?? null,
            refreshPaused: automation?.paused ?? null,
            pending: automation?.pending ?? null,
          }),
        );
        return;
      }
      console.log(
        `Project: ${safeLine(project.name)}\nRoot: ${safeLine(project.rootPath)}\nID: ${project.id}`,
      );
      console.log(
        `Registered: ${yesNo(status.registered)}\nConfiguration: ${status.configuration}`,
      );
      console.log(
        `Data directory: ${safeLine(status.dataDirectory)}\nDatabase: ${status.database.state}${status.database.schemaVersion ? ` (schema ${status.database.schemaVersion})` : ""}`,
      );
      console.log(
        `Daemon: ${daemon ? `running (${native ? "Rust" : "Node compatibility"}, PID ${daemon.pid})` : "not responding"}`,
      );
      console.log(
        `Worktree: ${safeLine(project.workingPath)}\nBranch: ${safeLine(status.project.branch ?? "unattached")}`,
      );
      const automation = printAutomation(project, status.dataDirectory);
      console.log("Integrations:");
      for (const adapter of adapters) {
        const info = adapter.inspect(project.workingPath);
        console.log(
          `  ${info.provider.displayName}: installed ${yesNo(info.installed)}, detected ${yesNo(info.detected)}, MCP configuration ${info.configuration}, managed installation ${yesNo(automation?.integrations.some((item) => item.provider === info.provider.id && item.ready) ?? false)}, host connection unverified`,
        );
      }
    });

  program
    .command("doctor")
    .description("Check local requirements and configuration")
    .option("--json", "Print machine-readable diagnostics")
    .option("--report", "Print a redacted report suitable for sharing")
    .action(async ({ json, report }: { json?: boolean; report?: boolean }) => {
      if (json || report) {
        const result = await diagnosticReport(version);
        console.log(JSON.stringify(result, null, 2));
        if (!result.ok) process.exitCode = 1;
        return;
      }
      const project = resolveProject(process.cwd(), dataDirectory());
      const directory = dataDirectory();
      const status = projectStatus(project, directory);
      let passed = true;
      function check(name: string, ok: boolean, detail: string) {
        passed &&= ok;
        console.log(`[${ok ? "OK" : "FAIL"}] ${name} — ${detail}`);
      }

      const nodeOk = supportedNode();
      console.log(`[INFO] CtxFlow — ${version}`);
      console.log(
        `[INFO] Git — ${project.git ? `${project.git.linked ? "Linked worktree" : "Checkout"} · ${safeLine(status.project.branch ?? "detached or unborn")}` : "Non-Git directory"}.`,
      );
      check(
        "Node.js",
        nodeOk,
        nodeOk ? process.versions.node : "Install Node.js 24.14+ or 26 LTS.",
      );
      check(
        "Project configuration",
        status.configuration === "valid",
        status.configuration === "valid"
          ? ".ctxflow/project.json"
          : status.configuration === "invalid"
            ? "Review .ctxflow/project.json and its permissions; move an invalid file aside before running ctxflow init."
            : "Run ctxflow init from the project directory.",
      );

      try {
        verifySqlite();
        check("SQLite", true, "The local SQLite driver is available.");
      } catch {
        check(
          "SQLite",
          false,
          "Reinstall dependencies for this Node version and architecture.",
        );
      }
      check(
        "Database and schema",
        status.database.state === "healthy",
        status.database.state === "healthy"
          ? `Schema ${status.database.schemaVersion}`
          : status.database.state === "missing"
            ? "Run ctxflow init to create the database."
            : "Check data directory permissions, database integrity, and CtxFlow version.",
      );
      check(
        "Project registration",
        status.registered,
        status.registered
          ? project.id
          : "Run ctxflow init to register this directory.",
      );

      try {
        ensurePrivateDirectory(directory);
        accessSync(directory, constants.R_OK | constants.X_OK);
        // An actual write checks Windows ACLs and read-only volumes.
        rmdirSync(mkdtempSync(join(directory, "doctor-")));
        check("Data directory permissions", true, safeLine(directory));
      } catch {
        check(
          "Data directory permissions",
          false,
          "Run ctxflow init or select a writable private CTXFLOW_DATA_DIR (0700 on Unix).",
        );
      }
      try {
        await checkIpc(directory);
        check(
          "Local IPC",
          true,
          "A private endpoint accepted a local health request.",
        );
      } catch (error) {
        const detail =
          error instanceof Error
            ? safeLine(error.message)
            : "Check local socket or named pipe permissions.";
        check("Local IPC", false, detail);
      }

      printAutomation(project, directory);
      const native = await nativeHealth(directory).catch(() => undefined);
      const node = native ? undefined : await daemonHealth(directory);
      console.log(
        `[INFO] Daemon — ${native ? "Rust" : node ? "Node compatibility" : "offline; persisted context remains available"}.`,
      );
      console.log(
        "[INFO] Hook approval — review in each provider. Use CTXFLOW_HOOK_PROFILE=1 for timing-only hook diagnostics.",
      );
      for (const adapter of adapters) {
        const info = adapter.inspect(project.workingPath, { version: true });
        console.log(
          info.detected
            ? `[OK] ${info.provider.displayName} — executable detected${info.version ? ` (${info.version})` : ""}.`
            : `[INFO] ${info.provider.displayName} — optional executable not detected on PATH.`,
        );
        if (info.configuration === "invalid") {
          check(
            `${info.provider.displayName} MCP configuration`,
            false,
            "Review the project-level ctxflow stdio server entry and its command and args.",
          );
        } else {
          console.log(
            `[INFO] ${info.provider.displayName} MCP configuration — ${info.configuration}.`,
          );
        }
      }
      if (!passed) process.exitCode = 1;
    });
  return program;
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

export async function runCli(
  version: string,
  argv = process.argv,
): Promise<void> {
  try {
    await createCli(version).exitOverride().parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode;
      return;
    }
    console.error(
      `CtxFlow: ${error instanceof Error ? safeLine(error.message) : "The command failed."}`,
    );
    process.exitCode = 1;
  }
}
